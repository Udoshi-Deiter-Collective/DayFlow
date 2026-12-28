//! Integration tests driven by scripts/test-chat-e2e.mjs on disposable accounts.
use super::*;
async fn check_web_file(api: &mut Api, rx: &mpsc::Receiver<Event>, id: &str, me: &V) -> Result<()> {
    let request = uuid::Uuid::new_v4();
    let file = tokio::task::LocalSet::new()
        .run_until(async {
            api.run(Command::Shared(id.into(), request, None)).await?;
            tokio::time::timeout(Duration::from_secs(30), async {
                let mut files = vec![];
                loop {
                    for e in rx.try_iter() {
                        if let Event::Shared(key, items, _, done, partial) = e {
                            ensure!(key == request && !partial);
                            files.extend(items.into_iter().filter(|m| {
                                m["file"]["name"] == "web-image.png" && m["senderId"] == *me
                            }));
                            if done {
                                ensure!(
                                    files.len() == 1,
                                    "Expected one earlier web image, got {}",
                                    files.len()
                                );
                                return Ok::<V, anyhow::Error>(files[0]["file"].clone());
                            }
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            })
            .await?
        })
        .await?;
    let data = api.download(id, &file).await?;
    ensure!(
        data == include_bytes!("../../assets/linux/32.png"),
        "Image differs"
    );
    api.thumbnails(id.into(), vec![file.clone()]);
    tokio::time::timeout(Duration::from_secs(10), async {
        while !rx
            .try_iter()
            .any(|e| matches!(e,Event::Thumbnail(room,fid,_) if room==id && fid==file["id"]))
        {
            tokio::time::sleep(Duration::from_millis(75)).await;
        }
    })
    .await?;
    println!(
        "Same-account web upload found beyond current page, bytes and inline preview verified"
    );
    Ok(())
}

async fn sign_in() -> Result<(Api, mpsc::Receiver<Event>, V)> {
    let base = "http://127.0.0.1:24173";
    let (tx, rx) = mpsc::channel();
    let mut api = Api::new(base, tx);
    if std::env::var("DAYFLOW_TEST_KEYRING").as_deref() == Ok("yes") {
        api.store = Some(crate::keychain::Slot::new(
            "my.dayflow.messenger.test",
            "loopback",
        ));
    }
    let (url, listener) = crate::browser::begin(base).await?;
    std::fs::write(std::env::var("DAYFLOW_TEST_URL_FILE")?, url)?;
    let (code, verifier) = listener.wait().await?;
    api.run(Command::Exchange(code, verifier)).await?;
    let people = rx
        .try_iter()
        .find_map(|e| {
            if let Event::Directory(v, _) = e {
                Some(v)
            } else {
                None
            }
        })
        .unwrap();
    Ok((api, rx, people))
}
#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires the --native-relay test driver"]
async fn relay_desktop() -> Result<()> {
    let (mut api, rx, people) = sign_in().await?;
    ensure!(api.matrix.is_none());
    let alice = list(&people["people"])
        .into_iter()
        .find(|p| p["name"] == "alice")
        .unwrap();
    api.run(Command::Create(vec![s(&alice, "id").into()], String::new()))
        .await?;
    let id = api.active.clone();
    let initial_read = api.last_read.clone();
    let endpoint = format!("chat/rooms/{id}/messages");
    for n in 0..52 {
        api.call(
            &endpoint,
            json!({"text":format!("Message {n}"),"clientId":uuid::Uuid::new_v4().to_string()}),
        )
        .await?;
    }
    api.run(Command::Focus(false)).await?;
    api.run(Command::Refresh).await?;
    ensure!(api.last_read == initial_read);
    api.run(Command::Focus(true)).await?;
    ensure!(api.last_read.as_ref().is_some_and(|(chat, _)| chat == &id));
    api.run(Command::Send(id.clone(), "Relay test from native".into()))
        .await?;
    let history = || {
        rx.try_iter()
            .filter_map(|ev| match ev {
                Event::History(_, lines) => Some(lines),
                _ => None,
            })
            .last()
            .unwrap()
    };
    let first = history();
    ensure!(
        first.len() < 53 && !first.iter().any(|m| m["file"]["name"] == "web-image.png"),
        "Expected one page"
    );
    check_web_file(&mut api, &rx, &id, &people["me"]).await?;
    api.run(Command::More(id.clone())).await?;
    let all = history();
    ensure!(
        all[0]["file"]["name"] == "web-image.png" && all[1]["text"] == "Message 0",
        "Missing first page"
    );
    for added in [true, false] {
        api.run(Command::React(
            id.clone(),
            all[1]["id"].clone(),
            "👍".into(),
        ))
        .await?;
        ensure!(list(&history()[1]["reactions"]).is_empty() != added);
    }
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("relay.txt");
    std::fs::write(&path, "relay file")?;
    api.run(Command::Upload(id.clone(), path, Arc::new(false.into())))
        .await?;
    let file = history()
        .into_iter()
        .find(|m| m["file"]["name"] == "relay.txt")
        .unwrap();
    ensure!(api.download(&id, &file["file"]).await? == b"relay file");
    for _ in 0..25 {
        api.run(Command::Refresh).await?;
        if history().iter().any(|m| m["text"] == "Relay response") {
            let path = std::env::var("DAYFLOW_TEST_URL_FILE")?;
            std::fs::write(format!("{path}.ring"), "ready")?;
            for decline in [true, false] {
                tokio::time::timeout(Duration::from_secs(30), async {
                    loop {
                        if rx.try_iter().any(|event| match event {
                            Event::Live(v) => {
                                v["type"] == "call"
                                    && v["ring"] == true
                                    && v["call"]["roomId"] == id
                                    && v["call"]["by"] != people["me"]
                            }
                            _ => false,
                        }) {
                            break;
                        }
                        tokio::time::sleep(Duration::from_millis(150)).await;
                    }
                })
                .await
                .map_err(|_| anyhow!("Missing incoming call"))?;
                if decline {
                    api.run(Command::Decline(id.clone())).await?;
                } else {
                    api.run(Command::Dial(id.clone(), true)).await?;
                    let state = rx
                        .try_iter()
                        .find_map(|e| match e {
                            Event::Connected(_, state) => Some(state),
                            _ => None,
                        })
                        .ok_or(anyhow!("No incoming session"))?;
                    tokio::time::timeout(Duration::from_secs(35), async {
                        loop {
                            let done = {
                                let current = state.lock().unwrap();
                                current.received_audio > 5 && current.received_video > 5
                            };
                            if done && std::path::Path::new(&format!("{path}.answered")).exists() {
                                break;
                            }
                            tokio::time::sleep(Duration::from_millis(200)).await;
                        }
                    })
                    .await
                    .map_err(|_| anyhow!("Missing incoming media"))?;
                    let casey = list(&people["people"])
                        .into_iter()
                        .find(|p| p["name"] == "casey")
                        .unwrap();
                    api.run(Command::Ring(id.clone(), s(&casey, "id").into()))
                        .await?;
                    tokio::time::timeout(Duration::from_secs(35), async {
                        while !std::path::Path::new(&format!("{path}.conference")).exists() {
                            tokio::time::sleep(Duration::from_millis(200)).await;
                        }
                    })
                    .await
                    .map_err(|_| anyhow!("Guest did not join"))?;
                    api.run(Command::Control(crate::call::Control::End)).await?;
                    api.run(Command::Leave(id.clone())).await?;
                }
            }
            api.run(Command::Logout).await?;
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(750)).await;
    }
    anyhow::bail!("Missing browser response")
}
#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires the disposable DayFlow Matrix stack with the approved-browser test driver"]
async fn encrypted_desktop() -> Result<()> {
    let (mut api, rx, people) = sign_in().await?;
    let sdk = api.matrix.as_ref().unwrap().sdk().await?;
    let path = std::env::var("DAYFLOW_TEST_URL_FILE")?;
    tokio::time::sleep(Duration::from_secs(3)).await;
    api.keys.run(&sdk, "verify", "").await?;
    tokio::time::timeout(Duration::from_secs(50), async {
        let mut matched = false;
        loop {
            tokio::time::sleep(Duration::from_millis(400)).await;
            let state = api.keys.run(&sdk, "status", "").await?;
            if let Some(compare) = state["compare"].as_str() {
                if !matched {
                    std::fs::write(format!("{path}.compare"), compare)?;
                    if std::path::Path::new(&format!("{path}.confirm")).exists() {
                        api.keys.run(&sdk, "match", "").await?;
                        matched = true;
                    }
                }
            }
            if state["waiting"] != true {
                ensure!(
                    matched && state["result"] != "Verification ended",
                    "Approval failed"
                );
                break;
            }
        }
        Ok::<(), anyhow::Error>(())
    })
    .await??;
    let room = api
        .rooms
        .iter()
        .find(|r| r["encrypted"] == true)
        .ok_or(anyhow!("No previous chat"))?
        .clone();
    let restored = tokio::time::timeout(Duration::from_secs(35), async {
        loop {
            if api
                .matrix
                .as_ref()
                .unwrap()
                .messages(&room)
                .await?
                .iter()
                .any(|m| m["text"] == "Before desktop login")
            {
                break;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        Ok::<(), anyhow::Error>(())
    })
    .await;
    ensure!(
        restored.is_ok(),
        "SAS verified but older history unavailable. Has backup access: {}",
        sdk.encryption().backups().are_enabled().await
    );
    restored??;
    api.run(Command::Focus(false)).await?;
    api.run(Command::Select(s(&room, "id").to_owned())).await?;
    api.run(Command::Refresh).await?;
    ensure!(!api.matrix.as_ref().unwrap().acknowledged(&room));
    api.run(Command::Focus(true)).await?;
    ensure!(api.matrix.as_ref().unwrap().acknowledged(&room));
    println!("Verified history restored before manual recovery and acknowledged only on focus");
    let key = std::fs::read_to_string(format!("{path}.recovery"))?;
    ensure!(api.keys.run(&sdk, "recover", "invalid").await.is_err());
    let state = api.keys.run(&sdk, "recover", &key).await?;
    ensure!(state["held"] == true, "Missing backup");
    let id = list(&people["people"])
        .into_iter()
        .find(|p| p["name"] == "alice")
        .unwrap()["id"]
        .clone();
    api.run(Command::Create(
        vec![id.as_str().unwrap().into()],
        String::new(),
    ))
    .await?;
    tokio::time::sleep(Duration::from_secs(5)).await;
    api.run(Command::Send(api.active.clone(), "Hello from Linux".into()))
        .await?;
    ensure!(
        api.rooms
            .iter()
            .any(|r| r["id"] == api.active && r["encrypted"] == true),
        "Room not encrypted"
    );
    let folder = tempfile::tempdir()?;
    let note = folder.path().join("native.txt");
    std::fs::write(&note, b"from the desktop")?;
    api.run(Command::Upload(
        api.active.clone(),
        note,
        Arc::new(false.into()),
    ))
    .await?;
    let mut reacted = false;
    for _ in 0..35 {
        api.run(Command::Refresh).await?;
        for e in rx.try_iter() {
            if let Event::History(_, lines) = e {
                if let Some(m) = lines
                    .iter()
                    .find(|m| m["text"] == "See you at six" && m["isEncrypted"] == true)
                {
                    if !reacted {
                        api.run(Command::React(
                            api.active.clone(),
                            m["id"].clone(),
                            "👍".into(),
                        ))
                        .await?;
                        reacted = true;
                    }
                    if let Some(f) = lines.iter().find(|m| m["file"]["name"] == "reply.txt") {
                        let bytes = api.download(&api.active.clone(), &f["file"]).await?;
                        assert_eq!(bytes, b"from the browser");
                        ensure!(
                            lines.iter().any(|m| m["text"] == "Hello from Linux"
                                && !list(&m["reactions"]).is_empty()),
                            "Missing reaction"
                        );
                        api.run(Command::Dial(api.active.clone(), true)).await?;
                        let state = rx
                            .try_iter()
                            .find_map(|e| {
                                if let Event::Connected(_, state) = e {
                                    Some(state)
                                } else {
                                    None
                                }
                            })
                            .unwrap();
                        for _ in 0..100 {
                            tokio::time::sleep(Duration::from_millis(300)).await;
                            let current = state.lock().unwrap().clone();
                            if current.received_audio > 5 && current.received_video > 5 {
                                break;
                            }
                            if rx.try_iter().any(|e| matches!(e, Event::Left(..))) {
                                anyhow::bail!("Native LiveKit session disconnected")
                            }
                        }
                        let current = state.lock().unwrap().clone();
                        ensure!(
                            current.received_audio > 5 && current.received_video > 5,
                            "Received {} audio frames and {} video frames",
                            current.received_audio,
                            current.received_video
                        );
                        tokio::time::timeout(Duration::from_secs(65), async {
                            while !std::path::Path::new(&format!("{path}.received")).exists() {
                                tokio::time::sleep(Duration::from_millis(200)).await;
                            }
                        })
                        .await?;
                        if std::env::var("DAYFLOW_TEST_SCREEN").as_deref() == Ok("xvfb") {
                            api.run(Command::Control(crate::call::Control::Share))
                                .await?;
                            tokio::time::timeout(Duration::from_secs(55), async {
                                while !std::path::Path::new(&format!("{path}.screen")).exists() {
                                    tokio::time::sleep(Duration::from_millis(200)).await;
                                }
                            })
                            .await?;
                            api.run(Command::Control(crate::call::Control::Share))
                                .await?;
                        }
                        api.run(Command::Control(crate::call::Control::End)).await?;
                        api.run(Command::Leave(api.active.clone())).await?;
                        let find = |name: &str| {
                            list(&people["people"])
                                .into_iter()
                                .find(|p| p["name"] == name)
                                .unwrap()["id"]
                                .as_str()
                                .unwrap()
                                .to_owned()
                        };
                        let direct = api.active.clone();
                        api.run(Command::Invite(
                            direct.clone(),
                            vec![find("casey")],
                            "Trail team".into(),
                            true,
                        ))
                        .await?;
                        ensure!(api.active != direct && api.room(&direct)?["isGroup"] != true);
                        api.run(Command::Send(api.active.clone(), "Group hello".into()))
                            .await?;
                        api.run(Command::Invite(
                            api.active.clone(),
                            vec![find("robin")],
                            String::new(),
                            false,
                        ))
                        .await?;
                        api.run(Command::Send(api.active.clone(), "Everyone is here".into()))
                            .await?;
                        ensure!(api.room(&api.active)?["encrypted"] == true);
                        // Cross a Matrix page boundary in the original direct chat.
                        let original = api.room(&direct)?;
                        let matrix = api.matrix.as_ref().unwrap();
                        for n in 0..51 {
                            matrix.send(&original, &format!("History {n}")).await?;
                        }
                        api.run(Command::Select(direct.clone())).await?;
                        let newest = || {
                            rx.try_iter()
                                .filter_map(|event| match event {
                                    Event::History(id, items) if id == direct => Some(
                                        items
                                            .into_iter()
                                            .filter(|item| item["isEncrypted"] == true)
                                            .collect::<Vec<_>>(),
                                    ),
                                    _ => None,
                                })
                                .last()
                                .unwrap()
                        };
                        let page = newest();
                        ensure!(
                            page.len() == 50 && page[0]["text"] == "History 1",
                            "Received {} Matrix messages, first item {:?}, last item {:?}",
                            page.len(),
                            page.first().map(|m| &m["text"]),
                            page.last().map(|m| &m["text"])
                        );
                        check_web_file(&mut api, &rx, &direct, &people["me"]).await?;
                        api.run(Command::More(direct.clone())).await?;
                        let extended = newest();
                        ensure!(extended[0]["text"] == "Before desktop login");
                        ensure!(extended.last().unwrap()["text"] == "History 50");
                        println!("Verified Matrix paging through pre-login history");
                        // Only the local disposable test account has its key rotated.
                        ensure!(api.base == "http://127.0.0.1:24173");
                        let replacement = api.keys.run(&sdk, "generate", "").await?;
                        let fresh = s(&replacement, "key");
                        ensure!(
                            fresh.len() > 40 && fresh != key,
                            "Recovery key generation failed"
                        );
                        std::fs::write(format!("{path}.recovery"), fresh)?;
                        tokio::time::sleep(Duration::from_secs(4)).await;
                        if let Some(entry) = api.store.take() {
                            ensure!(api.matrix.as_ref().unwrap().persistent().await);
                            let device = sdk.device_id().unwrap().to_string();
                            // Only the disposable loopback relay uses HTTP.
                            let cookie = entry.get().ok().flatten().ok_or_else(|| anyhow!("No kept session"))?;
                            ensure!(cookie.contains("; Secure;"));
                            ensure!(entry.set(&cookie.replace("; Secure;", ";")), "Session not kept");
                            drop(sdk);
                            drop(api);
                            let (tx, _events) = mpsc::channel();
                            let mut reopened = Api::new("http://127.0.0.1:24173", tx);
                            reopened.store = Some(entry);
                            reopened.resume().await;
                            ensure!(!reopened.token.is_empty(), "Session not restored");
                            reopened.run(Command::Select(direct.clone())).await?;
                            let persisted = reopened.matrix.as_ref().unwrap();
                            ensure!(
                                persisted.sdk().await?.device_id().unwrap().as_str() == device,
                                "Matrix device changed"
                            );
                            let messages = persisted.history(&reopened.room(&direct)?, 100).await?;
                            ensure!(
                                messages.iter().any(|v| v["text"] == "Before desktop login"),
                                "Earlier messages missing on restart"
                            );
                            reopened.run(Command::Logout).await?;
                            ensure!(
                                crate::keychain::Slot::new("my.dayflow.messenger.test", "loopback")
                                    .get()
                                    == Ok(None)
                            );
                            println!("Reopened the same device, recovered history and cleared session at logout");
                        } else {
                            api.run(Command::Logout).await?;
                        }
                        return Ok(());
                    }
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    anyhow::bail!("No encrypted reply")
}
