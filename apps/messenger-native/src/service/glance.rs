//! Glance over the relay: the `/v1/assistant` calls of the web app's `glanceApi.ts`.
//!
//! Each call runs as a task of its own. A reply can take most of a minute to stream, and the
//! worker's one loop also sends and fetches messages.
use super::*;

/// What a reply may wait for in all. The relay's own calls upstream give up before this.
const REPLY: Duration = Duration::from_secs(150);
/// As the web app: an approval sends mail or writes a calendar, and may take a while.
const APPROVAL: Duration = Duration::from_secs(40);
pub const UNKNOWN: &str = "Connection lost while executing — outcome is unknown. Check your Sent folder or calendar before retrying.";

/// Reads a stream of server-sent events as it arrives, in pieces of any size.
#[derive(Default)]
pub struct Frames(Vec<u8>);
impl Frames {
    /// The events completed by these bytes: the name of each and what it carries.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<(String, V)> {
        self.0.extend_from_slice(bytes);
        let mut out = vec![];
        while let Some(i) = self.0.windows(2).position(|w| w == b"\n\n") {
            out.extend(frame(&self.0[..i]));
            self.0.drain(..i + 2);
        }
        out
    }
    /// What is left when the stream ends without a blank line after its last event.
    pub fn rest(&mut self) -> Option<(String, V)> {
        frame(&std::mem::take(&mut self.0))
    }
}
fn frame(bytes: &[u8]) -> Option<(String, V)> {
    let text = std::str::from_utf8(bytes).ok()?;
    let field = |name: &str| {
        text.lines()
            .find_map(|l| l.strip_prefix(name))
            .map(str::trim)
    };
    let data = serde_json::from_str(field("data:")?).ok()?;
    Some((field("event:").unwrap_or_default().into(), data))
}
/// A reply as it builds up.
#[derive(Default)]
pub struct Reply {
    pub text: String,
    done: Option<V>,
}
impl Reply {
    /// Takes one event. True when the text grew.
    pub fn take(&mut self, name: &str, data: V) -> bool {
        match name {
            "delta" => {
                self.text.push_str(s(&data, "text"));
                !s(&data, "text").is_empty()
            }
            "done" => {
                if !s(&data, "reply").trim().is_empty() {
                    self.text = s(&data, "reply").into();
                }
                self.done = Some(data);
                true
            }
            _ => false,
        }
    }
    /// What to show at the end, or nothing if no text came. A stream that broke off before `done`
    /// keeps its text and nothing else: half a reply must not carry anything that can be acted on.
    pub fn finish(self, request: u64) -> Option<V> {
        if self.text.is_empty() {
            return None;
        }
        let done = self.done.unwrap_or(V::Null);
        let strings = |key: &str, most: usize| -> Vec<String> {
            list(&done[key])
                .iter()
                .filter_map(|v| v.as_str().map(str::trim))
                .filter(|v| !v.is_empty())
                .take(most)
                .map(|v| v.chars().take(120).collect())
                .collect()
        };
        let sources: Vec<_> = list(&done["citations"])
            .into_iter()
            .filter(|c| crate::actions::url(s(c, "url")).is_some())
            .take(8)
            .collect();
        let proposals: Vec<_> = list(&done["externalProposals"])
            .into_iter()
            .filter(|p| !s(p, "id").is_empty() && p["version"].is_u64())
            .collect();
        let drafts: Vec<_> = list(&done["drafts"])
            .into_iter()
            .filter(|d| !s(d, "body").trim().is_empty())
            .take(3)
            .collect();
        Some(json!({
            "type":"done","request":request,"text":self.text,"complete":!done.is_null(),
            "followUps":strings("followUps",4),"sources":sources,"proposals":proposals,
            "drafts":drafts,
        }))
    }
}
/// What is sent for one question. `context` is empty unless the user shares the conversation.
pub fn body(message: &str, history: &[V], context: &str) -> V {
    let turns: Vec<_> = history
        .iter()
        .filter(|m| matches!(s(m, "role"), "user" | "assistant") && !s(m, "text").trim().is_empty())
        .collect();
    let history: Vec<_> = turns[turns.len().saturating_sub(14)..]
        .iter()
        .map(|m| {
            json!({"role":s(m,"role"),"text":s(m,"text").trim().chars().take(3000).collect::<String>()})
        })
        .collect();
    json!({
        "message":message.trim().chars().take(4000).collect::<String>(),
        "history":history,
        "context":context.chars().take(24_000).collect::<String>(),
        "persona":"warm","lang":"auto","mode":"fast","webSearch":"auto",
        "hasHubContext":false,"privacyCurtain":false,"attachments":[],
    })
}
fn problem(v: &V, otherwise: &str) -> String {
    v["error"]["message"]
        .as_str()
        .or_else(|| v["message"].as_str())
        .unwrap_or(otherwise)
        .into()
}
impl Api {
    fn glance(&self, method: Method, path: &str, wait: Duration) -> reqwest::RequestBuilder {
        let r = self
            .http
            .request(method, format!("{}/v1/assistant/{path}", self.base))
            .timeout(wait);
        if self.token.is_empty() {
            r
        } else {
            r.bearer_auth(&self.token)
        }
    }
    /// Whether the relay has an assistant at all.
    pub(super) fn glance_status(&self) {
        let (request, events) = (
            self.glance(Method::GET, "status", Duration::from_secs(8)),
            self.events.clone(),
        );
        tokio::spawn(async move {
            let status = match request.send().await {
                Ok(r) if r.status().is_success() => r.json::<V>().await.unwrap_or_default(),
                _ => V::Null,
            };
            let _ = events.send(Event::Glance(json!({"type":"status","status":status})));
        });
    }
    /// Asks, and sends back the reply as it grows. A new question, or `None`, stops the last.
    pub(super) fn glance_ask(&mut self, ask: Option<(u64, V)>) {
        self.asking = None;
        let Some((request, body)) = ask else { return };
        let (call, events) = (
            self.glance(Method::POST, "chat/stream", REPLY).json(&body),
            self.events.clone(),
        );
        self.asking = Some(stream::Stream(tokio::spawn(async move {
            let fail =
                |text: &str| Event::Glance(json!({"type":"failed","request":request,"text":text}));
            let mut response = match call.send().await {
                Ok(r) if r.status().is_success() => r,
                Ok(r) => {
                    let text = match r.status().as_u16() {
                        401 => "Your session has expired. Ask again in a moment.".into(),
                        429 => "Glance is busy. Try again in a minute.".into(),
                        _ => problem(
                            &r.json::<V>().await.unwrap_or_default(),
                            "Glance is unavailable right now.",
                        ),
                    };
                    let _ = events.send(fail(&text));
                    return;
                }
                Err(_) => {
                    let _ = events.send(fail("Could not reach DayFlow. Check your connection."));
                    return;
                }
            };
            let (mut frames, mut reply) = (Frames::default(), Reply::default());
            while let Ok(Some(chunk)) = response.chunk().await {
                let mut grew = false;
                for (name, data) in frames.feed(&chunk) {
                    grew |= reply.take(&name, data);
                }
                if grew {
                    let grown = json!({"type":"delta","request":request,"text":reply.text});
                    if events.send(Event::Glance(grown)).is_err() {
                        return;
                    }
                }
            }
            if let Some((name, data)) = frames.rest() {
                reply.take(&name, data);
            }
            let _ = events.send(
                reply
                    .finish(request)
                    .map(Event::Glance)
                    .unwrap_or_else(|| fail("Glance did not answer. Try again.")),
            );
        })));
    }
    /// Approves or cancels something Glance proposed to do outside DayFlow.
    pub(super) fn glance_decide(&self, id: String, version: u64, approve: bool) {
        let path = format!(
            "proposals/{id}/{}",
            if approve { "approve" } else { "cancel" }
        );
        let mut call = self.glance(Method::POST, &path, APPROVAL);
        if approve {
            call = call.json(&json!({"version":version,"privacyCurtain":false}));
        }
        let events = self.events.clone();
        tokio::spawn(async move {
            let mut out = json!({"type":"proposal","id":id});
            match call.send().await {
                Ok(r) => {
                    let ok = r.status().is_success();
                    let v = r.json::<V>().await.unwrap_or_default();
                    out["proposal"] = v["proposal"].clone();
                    if !ok {
                        out["error"] = json!(problem(&v, "Glance could not do that."));
                    } else if !v["proposal"].is_object() {
                        out["error"] = json!("DayFlow sent an answer Messenger could not read.");
                    }
                }
                Err(_) if approve => out["error"] = json!(UNKNOWN),
                Err(_) => out["error"] = json!("Could not reach DayFlow to cancel."),
            }
            let _ = events.send(Event::Glance(out));
        });
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const STREAM: &str = "event: delta\ndata: {\"text\":\"Hel\"}\n\nevent: delta\ndata: {\"text\":\"lo\"}\n\n: keep-alive\n\nevent: delta\ndata: not json\n\nevent: done\ndata: {\"reply\":\"Hello.\",\"followUps\":[\" More \",\"\",7],\"citations\":[{\"title\":\"A\",\"url\":\"https://a.example/x\",\"domain\":\"a.example\"},{\"title\":\"B\",\"url\":\"javascript:alert(1)\"}],\"externalProposals\":[{\"id\":\"p1\",\"version\":1,\"kind\":\"send_email\",\"status\":\"pending\"},{\"id\":\"\",\"version\":1}],\"drafts\":[{\"kind\":\"message\",\"subject\":\"\",\"body\":\"See you at six\"},{\"kind\":\"note\",\"body\":\" \"}],\"actions\":[{\"type\":\"open_orbit\"}]}\n\n";
    fn read(stream: &[u8], piece: usize) -> Reply {
        let (mut frames, mut reply) = (Frames::default(), Reply::default());
        for chunk in stream.chunks(piece) {
            for (name, data) in frames.feed(chunk) {
                reply.take(&name, data);
            }
        }
        if let Some((name, data)) = frames.rest() {
            reply.take(&name, data);
        }
        reply
    }
    #[test]
    fn a_reply_reads_the_same_in_pieces_of_any_size() {
        for piece in [1, 2, 7, 64, STREAM.len()] {
            let v = read(STREAM.as_bytes(), piece).finish(3).unwrap();
            assert_eq!(v["text"], "Hello.");
            assert_eq!((&v["request"], &v["complete"]), (&json!(3), &json!(true)));
            assert_eq!(v["followUps"], json!(["More"]));
            // Only what can safely be shown and acted on comes through.
            assert_eq!(v["sources"].as_array().unwrap().len(), 1);
            assert_eq!(v["proposals"].as_array().unwrap().len(), 1);
            assert_eq!(v["drafts"].as_array().unwrap().len(), 1);
            assert!(v["actions"].is_null());
        }
    }
    #[test]
    fn a_reply_that_breaks_off_keeps_its_text_and_nothing_to_act_on() {
        let cut = STREAM.find("event: done").unwrap();
        // Up to the last whole event, and then partway into `done`.
        for end in [cut, cut + 60] {
            let v = read(&STREAM.as_bytes()[..end], 9).finish(1).unwrap();
            assert_eq!(
                (&v["text"], &v["complete"]),
                (&json!("Hello"), &json!(false))
            );
            for key in ["followUps", "sources", "proposals", "drafts"] {
                assert_eq!(v[key], json!([]));
            }
        }
        assert!(read(b"event: done\ndata: {\"reply\":\"\"}\n\n", 5)
            .finish(1)
            .is_none());
        assert!(read(b"", 5).finish(1).is_none());
        // The last event may come without its blank line.
        let v = read(b"event: done\ndata: {\"reply\":\"Hi\"}", 5)
            .finish(1)
            .unwrap();
        assert_eq!((&v["text"], &v["complete"]), (&json!("Hi"), &json!(true)));
    }
    #[test]
    fn a_question_carries_recent_turns_and_only_the_context_it_is_given() {
        let history: Vec<_> = (0..20)
            .map(|i| json!({"role":if i%2==0{"user"}else{"assistant"},"text":format!("turn {i}"),"proposals":[1]}))
            .chain([json!({"role":"assistant","text":"  "}), json!({"role":"note","text":"Stopped."})])
            .collect();
        let v = body("  What now?  ", &history, "");
        assert_eq!(
            (&v["message"], &v["context"]),
            (&json!("What now?"), &json!(""))
        );
        let turns = v["history"].as_array().unwrap();
        assert_eq!(turns.len(), 14);
        assert_eq!(turns[0], json!({"role":"user","text":"turn 6"}));
        assert_eq!(v["privacyCurtain"], false);
        assert_eq!(v["attachments"], json!([]));
        let long = "é".repeat(30_000);
        let v = body(&long, &[], &long);
        assert_eq!(v["message"].as_str().unwrap().chars().count(), 4000);
        assert_eq!(v["context"].as_str().unwrap().chars().count(), 24_000);
    }
    /// A relay of one conversation's worth: answers each call from a script, in pieces.
    async fn relay(
        script: Vec<(&'static str, Vec<&'static str>)>,
    ) -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(std::sync::Mutex::new(vec![]));
        let record = seen.clone();
        tokio::spawn(async move {
            for (status, pieces) in script {
                let (mut socket, _) = listener.accept().await.unwrap();
                let record = record.clone();
                tokio::spawn(async move {
                    let mut request = vec![];
                    let mut buffer = [0; 4096];
                    loop {
                        let n = socket.read(&mut buffer).await.unwrap_or(0);
                        request.extend_from_slice(&buffer[..n]);
                        let text = String::from_utf8_lossy(&request).to_string();
                        let Some((head, body)) = text.split_once("\r\n\r\n") else {
                            continue;
                        };
                        let length = head
                            .lines()
                            .find_map(|l| {
                                l.to_lowercase()
                                    .strip_prefix("content-length: ")?
                                    .parse()
                                    .ok()
                            })
                            .unwrap_or(0);
                        if n == 0 || body.len() >= length {
                            record.lock().unwrap().push(text);
                            break;
                        }
                    }
                    let head = format!("HTTP/1.1 {status}\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n");
                    let _ = socket.write_all(head.as_bytes()).await;
                    for piece in pieces {
                        if piece == "wait" {
                            tokio::time::sleep(Duration::from_secs(20)).await;
                        }
                        let _ = socket.write_all(piece.as_bytes()).await;
                        let _ = socket.flush().await;
                        tokio::time::sleep(Duration::from_millis(40)).await;
                    }
                });
            }
        });
        (base, seen)
    }
    async fn next(rx: &mpsc::Receiver<Event>) -> Option<V> {
        for _ in 0..150 {
            if let Ok(Event::Glance(v)) = rx.try_recv() {
                return Some(v);
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        None
    }
    #[tokio::test(flavor = "multi_thread")]
    async fn glance_over_a_relay() {
        let (base, seen) = relay(vec![
            ("200 OK", vec!["event: delta\ndata: {\"text\":\"Hel\"}\n\nevent: de", "lta\ndata: {\"text\":\"lo\"}\n\n", "event: done\ndata: {\"reply\":\"Hello.\",\"followUps\":[\"More\"]}\n\n"]),
            ("429 Too Many Requests", vec!["{}"]),
            ("200 OK", vec!["event: delta\ndata: {\"text\":\"Slow\"}\n\n", "wait"]),
            ("200 OK", vec!["{\"enabled\":true,\"provider\":\"gemini\"}"]),
            ("409 Conflict", vec!["{\"error\":{\"message\":\"That offer has expired.\"},\"proposal\":{\"id\":\"p1\",\"version\":2,\"status\":\"failed\"}}"]),
        ])
        .await;
        let (events, rx) = mpsc::channel();
        let mut api = Api::new(&base, events);
        api.token = "token-for-test".into();
        // A reply grows and completes.
        api.glance_ask(Some((5, body("Hi", &[], ""))));
        let mut grown = vec![];
        let done = loop {
            let v = next(&rx).await.expect("a reply");
            if v["type"] == "done" {
                break v;
            }
            assert_eq!((&v["type"], &v["request"]), (&json!("delta"), &json!(5)));
            grown.push(s(&v, "text").to_owned());
        };
        assert_eq!(grown.first().map(String::as_str), Some("Hel"));
        assert_eq!(grown.last().map(String::as_str), Some("Hello."));
        assert_eq!(
            (&done["text"], &done["complete"]),
            (&json!("Hello."), &json!(true))
        );
        assert_eq!(done["followUps"], json!(["More"]));
        // A busy relay says so.
        api.glance_ask(Some((6, body("Again", &[], ""))));
        let v = next(&rx).await.unwrap();
        assert_eq!((&v["type"], &v["request"]), (&json!("failed"), &json!(6)));
        assert!(s(&v, "text").contains("busy"));
        // Stopping ends a reply under way: nothing more comes of it.
        api.glance_ask(Some((7, body("Slowly", &[], ""))));
        assert_eq!(next(&rx).await.unwrap()["text"], "Slow");
        api.glance_ask(None);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(rx.try_recv().is_err());
        api.glance_status();
        let v = next(&rx).await.unwrap();
        assert_eq!(
            (&v["type"], &v["status"]["enabled"]),
            (&json!("status"), &json!(true))
        );
        api.glance_decide("p1".into(), 1, true);
        let v = next(&rx).await.unwrap();
        assert_eq!(v["error"], "That offer has expired.");
        assert_eq!(v["proposal"]["version"], 2);
        // With nothing listening, an approval's outcome is unknown and a status says so.
        let (events, rx) = mpsc::channel();
        let gone = Api::new("http://127.0.0.1:9", events);
        gone.glance_decide("p2".into(), 1, true);
        assert_eq!(next(&rx).await.unwrap()["error"], UNKNOWN);
        gone.glance_status();
        assert!(next(&rx).await.unwrap()["status"].is_null());
        // What the relay was sent: who asks, and the question with no conversation in it.
        let seen = seen.lock().unwrap();
        assert!(seen[0].starts_with("POST /v1/assistant/chat/stream HTTP/1.1"));
        assert!(seen[0]
            .to_lowercase()
            .contains("authorization: bearer token-for-test"));
        let sent: V = serde_json::from_str(seen[0].split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(
            (&sent["message"], &sent["context"]),
            (&json!("Hi"), &json!(""))
        );
        assert!(seen[3].starts_with("GET /v1/assistant/status "));
        assert!(seen[4].starts_with("POST /v1/assistant/proposals/p1/approve "));
        assert!(seen[4].ends_with("{\"privacyCurtain\":false,\"version\":1}"));
    }
}
