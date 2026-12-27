use super::*;
pub(super) struct Stream(pub(super) tokio::task::JoinHandle<()>);
impl Drop for Stream {
    fn drop(&mut self) {
        self.0.abort()
    }
}
impl Api {
    pub(super) fn follow(&mut self) {
        let base = self.base.clone();
        let token = self.token.clone();
        let events = self.events.clone();
        self.stream = Some(Stream(tokio::spawn(async move {
            let client = Client::new();
            loop {
                if let Ok(mut response) = client
                    .get(format!("{base}/v1/chat/stream"))
                    .bearer_auth(&token)
                    .send()
                    .await
                {
                    if response.status() == 401 {
                        break;
                    }
                    if response.status().is_success() {
                        let mut buffer = Vec::new();
                        while let Ok(Some(chunk)) = response.chunk().await {
                            buffer.extend_from_slice(&chunk);
                            if buffer.len() > 1024 * 1024 {
                                break;
                            }
                            while let Some(i) = buffer.windows(2).position(|w| w == b"\n\n") {
                                if let Some(data) = buffer[..i].strip_prefix(b"data: ") {
                                    if let Ok(event) = serde_json::from_slice(data) {
                                        if events.send(Event::Live(event)).is_err() {
                                            return;
                                        }
                                    }
                                }
                                buffer.drain(..i + 2);
                            }
                        }
                    }
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        })));
    }
}
