use super::*;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
#[test]
fn conversation_state_is_scoped_to_the_selected_room() {
    let mut a = App::new(true);
    let msg = "One\nTwo";
    a.edit(text_editor::Action::Edit(text_editor::Edit::Paste(
        Arc::new(msg.to_owned()),
    )));
    let _ = a.update(Msg::Drop(PathBuf::from("test.png")));
    let _ = a.update(Msg::Drop(PathBuf::from("test.png")));
    assert_eq!(a.extra.files["1"].len(), 1);
    let _ = a.update(Msg::Select("2".into()));
    assert!(a.extra.editor.text().trim().is_empty());
    let _ = a.update(Msg::Select("1".into()));
    assert_eq!(a.extra.editor.text().trim(), msg);
    let cancel = Arc::new(AtomicBool::new(false));
    a.extra.transfer = Some((cancel.clone(), 0.));
    let _ = a.receive(Event::Progress(0.6));
    assert_eq!(a.extra.transfer.as_ref().unwrap().1, 0.6);
    let _ = a.update(Msg::StopUpload);
    assert!(cancel.load(Ordering::Relaxed));
    let _ = a.receive(Event::Error("Upload cancelled.".into()));
    assert!(a.extra.transfer.is_none());
    assert_eq!(a.extra.files["1"].len(), 1);
    let _ = a.update(Msg::Remove(0));
    assert!(a.extra.files["1"].is_empty());
    let _ = a.update(Msg::Send);
    assert_eq!(a.history["1"].last().unwrap()["text"], msg);
}
#[test]
fn stream_events_and_unread_delivery() {
    let mut a = App::new(true);
    let _ = a.update(Msg::Sound);
    assert!(!a.sound);
    let _ = a.receive(Event::Live(
        json!({"type":"presence","id":"a","online":false}),
    ));
    assert_eq!(a.directory["people"][0]["online"], false);
    let _ = a.receive(Event::Live(
        json!({"type":"call","ring":true,"call":{"roomId":"2","by":"b"}}),
    ));
    assert!(a.extra.incoming.is_some());
    let _ = a.receive(Event::Live(json!({"type":"call-dismissed","roomId":"2"})));
    assert!(a.extra.incoming.is_none());
    assert!(a.extra.calls.contains_key("2"));
    let _ = a.receive(Event::Live(json!({"type":"call-ended","roomId":"2"})));
    assert!(!a.extra.calls.contains_key("2"));
    let mut rooms = a.rooms.clone();
    let line = json!({"senderId":"b","roomId":"2","text":"New","id":"test","at":chrono::Utc::now().to_rfc3339()});
    rooms[1]["unread"] = json!(3);
    rooms[1]["last"] = line.clone();
    let _ = a.receive(Event::Directory(a.directory.clone(), rooms));
    assert_eq!(a.recent.len(), 1);
    let _ = a.update(Msg::Select("2".into()));
    let _ = a.receive(Event::History("2".into(), vec![line]));
    assert_eq!(a.recent.len(), 1);
    assert!(!a.fresh(&json!({"at":"2001-01-01T00:00:00Z","senderId":"b"})));
    assert!(!a.fresh(&json!({"at":chrono::Utc::now().to_rfc3339(),"senderId":"you"})));
    assert!(!a.fresh(&json!({"at":chrono::Utc::now().to_rfc3339(),"senderId":"b","kind":"call"})));
}
#[test]
fn links_and_images() {
    assert!(actions::url("javascript:alert(1)").is_none());
    assert!(actions::url("https://user:password@example.test").is_none());
    assert!(actions::url("file:///tmp/private").is_none());
    assert_eq!(
        actions::url("Visit https://example.test/a.").as_deref(),
        Some("https://example.test/a")
    );
    assert!(media::picture(LOGO).is_ok());
    assert!(media::picture(b"not an image").is_err());
}
#[test]
fn both_bundled_alerts_decode() {
    for clip in [
        include_bytes!("../assets/message.mp3").as_slice(),
        include_bytes!("../assets/dayflow-alert.mp3").as_slice(),
    ] {
        let samples = rodio::Decoder::new(std::io::Cursor::new(clip)).unwrap();
        assert!(samples.into_iter().any(|s| s != 0));
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "Run only via test-linux-media.sh with virtual devices"]
fn isolated_media_and_keyring() -> anyhow::Result<()> {
    assert_eq!(std::env::var("DAYFLOW_VIRTUAL_DEVICES")?, "yes");
    let entry = keyring::Entry::new(
        "my.dayflow.messenger.test",
        &uuid::Uuid::new_v4().to_string(),
    )?;
    entry.set_password("disposable")?;
    assert_eq!(entry.get_password()?, "disposable");
    entry.delete_credential()?;
    assert!(entry.get_password().is_err());
    let capture = media::Capture::start()?;
    std::thread::sleep(std::time::Duration::from_millis(100));
    let note = capture.finish()?;
    let wav = hound::WavReader::open(&note)?;
    assert!(wav.duration() > 0);
    assert_eq!(wav.spec().channels, 1);
    for clip in [
        std::fs::read(&note)?,
        include_bytes!("../assets/message.mp3").to_vec(),
        include_bytes!("../assets/dayflow-alert.mp3").to_vec(),
    ] {
        let playback = media::Playback::play(clip)?;
        assert_eq!(playback.sink.volume(), 1.0);
        playback.sink.sleep_until_end();
    }
    Ok(())
}

#[tokio::test]
async fn approval_callback_and_exchange_proof() -> anyhow::Result<()> {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use sha2::{Digest, Sha256};
    let (start, listener) = browser::begin("https://example.invalid").await?;
    let url = reqwest::Url::parse(&start)?;
    let params = url.query_pairs().into_owned().collect::<HashMap<_, _>>();
    let code = "z".repeat(43);
    let callback = format!(
        "http://127.0.0.1:{}/callback?state={}&code={code}",
        params["port"], params["state"]
    );
    let recv = tokio::spawn(listener.wait());
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(5))
        .build()?;
    let response = client.get(callback).send().await?;
    assert!(response.status().is_success());
    let (received, verifier) = recv.await??;
    assert_eq!(received, code);
    assert_eq!(
        URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())),
        params["challenge"]
    );
    Ok(())
}

#[test]
fn conference_controls_and_answer_on_another_device() {
    let mut a = App::new(true);
    let _ = a.update(Msg::Sound);
    let _ = a.receive(Event::Live(
        json!({"type":"call","ring":true,"call":{"roomId":"2","by":"b"}}),
    ));
    assert!(a.extra.incoming.is_some());
    let _ = a.receive(Event::Live(
        json!({"type":"call","ring":false,"call":{"roomId":"2","by":"b","answered":true}}),
    ));
    assert!(a.extra.incoming.is_none());
    let _ = a.receive(Event::Connected("2".into(), Default::default()));
    let _ = a.update(Msg::Spotlight("screen".into()));
    let _ = a.update(Msg::Fold);
    assert!(a.extra.fold);
    assert_eq!(a.extra.spotlight, "screen");
    let _ = a.update(Msg::Spotlight("screen".into()));
    let _ = a.update(Msg::Fold);
    assert!(!a.extra.fold && a.extra.spotlight.is_empty());
    let _ = a.update(Msg::Devices);
    assert!(a.extra.devices);
    let _ = a.update(Msg::Ring("b".into()));
    assert!(!a.extra.devices);
    let _ = a.receive(Event::Left("2".into(), true));
    assert!(a.extra.session.is_none());
}

#[test]
#[ignore = "Pipe an image fixture into this test to validate desktop decoding without displaying it"]
fn image_from_pipe() -> anyhow::Result<()> {
    use std::io::Read;
    let mut data = Vec::new();
    std::io::stdin()
        .lock()
        .take(32 * 1024 * 1024)
        .read_to_end(&mut data)?;
    check_photo(&data)?;
    Ok(())
}

#[test]
fn web_photo_in_chat_and_shared() {
    check_photo(LOGO).unwrap();
}

fn check_photo(data: &[u8]) -> anyhow::Result<()> {
    let pic = crate::media::picture(data)?;
    let mut a = App::new(true);
    let file = json!({"id":"img","name":"sample.png","mime":"image/png","size":data.len()});
    let item = json!({"id":7,"roomId":"1","senderId":"me","kind":"file","file":file});
    a.shared = true;
    let request = uuid::Uuid::new_v4();
    a.extra.library.request = request;
    let _ = a.receive(Event::History(
        "1".into(),
        vec![json!({"id":"$event","kind":"text","text":"cached"})],
    ));
    let _ = a.receive(Event::RelayHistory("1".into(), vec![item.clone()]));
    assert_eq!(a.extra.requested, ["img"]);
    let _ = a.receive(Event::Shared(request, vec![item], None, true, false));
    assert_eq!(a.shared_items().len(), 2);
    let _ = a.receive(Event::Thumbnail("1".into(), "img".into(), pic.clone()));
    let _ = a.view();
    let _ = a.update(Msg::Preview(file.clone()));
    assert!(a.extra.picture.is_some());
    let _ = a.view();
    let _ = a.update(Msg::Select("2".into()));
    let _ = a.receive(Event::Thumbnail("1".into(), "img".into(), pic));
    let _ = a.receive(Event::Media("1".into(), file, Arc::new(data.to_vec())));
    assert!(a.extra.picture.is_none() && a.extra.pictures.is_empty());
    Ok(())
}
