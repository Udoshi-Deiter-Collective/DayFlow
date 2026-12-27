// Media lives in the SDK's native WebRTC engine. Only the latest preview frame
// per publication crosses to the Iced window.
use anyhow::{anyhow, ensure, Result};
use futures_util::StreamExt;
use iced::widget::image::Handle;
use livekit::webrtc::prelude::VideoBuffer;
use livekit::{
    options::TrackPublishOptions,
    prelude::*,
    webrtc::{
        desktop_capturer::{DesktopCaptureSourceType, DesktopCapturer, DesktopCapturerOptions},
        native::yuv_helper,
        video_frame::{
            native::VideoFrameBufferExt, I420Buffer, VideoFormatType, VideoFrame, VideoRotation,
        },
        video_source::{native::NativeVideoSource, RtcVideoSource, VideoResolution},
        video_stream::native::NativeVideoStream,
    },
};
use std::{
    collections::BTreeMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::sync::mpsc;

#[derive(Clone, Debug)]
pub enum Control {
    Mute,
    Camera,
    Share,
    Input(usize),
    Output(usize),
    End,
}
#[derive(Default, Clone)]
pub struct Display {
    #[cfg(test)]
    pub received_audio: usize,
    #[cfg(test)]
    pub received_video: usize,
    pub status: String,
    pub names: Vec<String>,
    pub muted: bool,
    pub camera: bool,
    pub share: bool,
    pub inputs: Vec<(usize, String)>,
    pub outputs: Vec<(usize, String)>,
    pub frames: BTreeMap<String, (String, Handle)>,
    pub warning: String,
}
pub type Shared = Arc<Mutex<Display>>;
pub struct Session {
    pub id: String,
    pub control: mpsc::UnboundedSender<Control>,
}
struct Feed {
    stop: Arc<AtomicBool>,
    track: LocalVideoTrack,
}
impl Drop for Feed {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release)
    }
}

fn frame(
    source: &NativeVideoSource,
    display: &Shared,
    screen: bool,
    w: u32,
    h: u32,
    stride: u32,
    bytes: &[u8],
) {
    if w == 0
        || h == 0
        || w > 8192
        || h > 8192
        || stride < w * 4
        || bytes.len() < (stride as usize * h as usize)
    {
        return;
    }
    let mut buf = I420Buffer::new(w, h);
    let (ys, us, vs) = buf.strides();
    let (y, u, v) = buf.data_mut();
    if screen {
        yuv_helper::argb_to_i420(bytes, stride, y, ys, u, us, v, vs, w as i32, h as i32);
    } else {
        yuv_helper::abgr_to_i420(bytes, stride, y, ys, u, us, v, vs, w as i32, h as i32);
    }
    let video = VideoFrame::new(VideoRotation::VideoRotation0, buf);
    source.capture_frame(&video);
    if !screen {
        display.lock().unwrap().frames.insert(
            "self".into(),
            ("You".into(), Handle::from_rgba(w, h, bytes.to_vec())),
        );
    }
}
fn capture(
    screen: bool,
    source: NativeVideoSource,
    display: Shared,
    stop: Arc<AtomicBool>,
) -> Result<()> {
    if screen {
        let mut capturer = DesktopCapturer::new(DesktopCapturerOptions::new(
            DesktopCaptureSourceType::Screen,
        ))
        .ok_or(anyhow!("Screen capture unavailable"))?;
        let selected = capturer
            .get_source_list()
            .into_iter()
            .next()
            .ok_or(anyhow!(
                "No display available. Check screen recording permission."
            ))?;
        let state = display.clone();
        capturer.start_capture(Some(selected), move |f| {
            if let Ok(f) = f {
                frame(
                    &source,
                    &state,
                    true,
                    f.width() as u32,
                    f.height() as u32,
                    f.stride(),
                    f.data(),
                )
            }
        });
        while !stop.load(Ordering::Acquire) {
            capturer.capture_frame();
            std::thread::sleep(Duration::from_millis(100))
        }
    } else {
        use nokhwa::{pixel_format::RgbAFormat, utils::*, Camera};
        let format = RequestedFormat::new::<RgbAFormat>(RequestedFormatType::Closest(
            CameraFormat::new_from(640, 480, FrameFormat::MJPEG, 30),
        ));
        #[cfg(target_os = "macos")]
        if !nokhwa::nokhwa_check() {
            let (tx, rx) = std::sync::mpsc::channel();
            nokhwa::nokhwa_initialize(move |granted| {
                let _ = tx.send(granted);
            });
            ensure!(
                rx.recv_timeout(Duration::from_secs(45)).unwrap_or(false)
                    && !stop.load(Ordering::Acquire),
                "Camera permission required."
            );
        }
        let mut camera = Camera::new(CameraIndex::Index(0), format)?;
        camera.open_stream()?;
        while !stop.load(Ordering::Acquire) {
            let image = camera.frame()?.decode_image::<RgbAFormat>()?;
            if stop.load(Ordering::Acquire) {
                break;
            }
            frame(
                &source,
                &display,
                false,
                image.width(),
                image.height(),
                image.width() * 4,
                image.as_raw(),
            );
        }
        let _ = camera.stop_stream();
    }
    Ok(())
}
async fn toggle(room: &Room, slot: &mut Option<Feed>, screen: bool, d: &Shared) -> Result<()> {
    if let Some(feed) = slot.take() {
        feed.stop.store(true, Ordering::Release);
        room.local_participant()
            .unpublish_track(&feed.track.sid())
            .await?;
        let mut state = d.lock().unwrap();
        if screen {
            state.share = false
        } else {
            state.camera = false;
            state.frames.remove("self");
        }
        return Ok(());
    }
    let source = NativeVideoSource::new(
        if screen {
            VideoResolution {
                width: 1920,
                height: 1080,
            }
        } else {
            VideoResolution {
                width: 640,
                height: 480,
            }
        },
        screen,
    );
    let track = LocalVideoTrack::create_video_track(
        if screen { "Screen" } else { "Camera" },
        RtcVideoSource::Native(source.clone()),
    );
    room.local_participant()
        .publish_track(
            LocalTrack::Video(track.clone()),
            TrackPublishOptions {
                source: if screen {
                    TrackSource::Screenshare
                } else {
                    TrackSource::Camera
                },
                ..Default::default()
            },
        )
        .await?;
    let stop = Arc::new(AtomicBool::new(false));
    *slot = Some(Feed {
        stop: stop.clone(),
        track,
    });
    {
        let mut state = d.lock().unwrap();
        if screen {
            state.share = true
        } else {
            state.camera = true
        }
    }
    let display = d.clone();
    std::thread::spawn(move || {
        if capture(screen, source, display.clone(), stop).is_err() {
            display.lock().unwrap().warning = if screen {
                "Cannot share this display. Check screen capture permissions."
            } else {
                "Camera unavailable. Check device permissions."
            }
            .into();
        }
    });
    Ok(())
}

async fn receive_video(track: RemoteVideoTrack, name: String, d: Shared) {
    let id = track.sid().to_string();
    let mut stream = NativeVideoStream::new(track.rtc_track());
    let mut last = None;
    while let Some(frame) = stream.next().await {
        if last.is_some_and(|t: std::time::Instant| t.elapsed().as_millis() < 66) {
            continue;
        }
        last = Some(std::time::Instant::now());
        let buf = frame.buffer.to_i420();
        let (w, h) = (buf.width(), buf.height());
        if w > 8192 || h > 8192 || w == 0 || h == 0 {
            continue;
        }
        let mut pixels = vec![0; w as usize * h as usize * 4];
        buf.to_argb(
            VideoFormatType::ABGR,
            &mut pixels,
            w * 4,
            w as i32,
            h as i32,
        );
        #[cfg(test)]
        {
            d.lock().unwrap().received_video += 1;
        }
        d.lock()
            .unwrap()
            .frames
            .insert(id.clone(), (name.clone(), Handle::from_rgba(w, h, pixels)));
    }
    d.lock().unwrap().frames.remove(&id);
}

async fn participate(
    url: &str,
    token: &str,
    video: bool,
    mut rx: mpsc::UnboundedReceiver<Control>,
    d: Shared,
) -> Result<()> {
    let audio = if cfg!(test) {
        None
    } else {
        PlatformAudio::new().ok()
    };
    let (room, mut events) = tokio::time::timeout(
        Duration::from_secs(20),
        Room::connect(url, token, RoomOptions::default()),
    )
    .await??;
    let mut camera = None;
    let mut sharing = None;
    let mut mic = None;
    let mut streams = BTreeMap::new();
    if let Some(a) = &audio {
        {
            let mut state = d.lock().unwrap();
            state.inputs = a.recording_devices().map(|d| (d.index, d.name)).collect();
            state.outputs = a.playout_devices().map(|d| (d.index, d.name)).collect();
        }
        let track = LocalAudioTrack::create_audio_track("Microphone", a.rtc_source());
        if room
            .local_participant()
            .publish_track(
                LocalTrack::Audio(track.clone()),
                TrackPublishOptions {
                    source: TrackSource::Microphone,
                    ..Default::default()
                },
            )
            .await
            .is_ok()
        {
            mic = Some(track)
        }
    }
    {
        let mut state = d.lock().unwrap();
        state.status = "Connected".into();
        if mic.is_none() {
            state.muted = true;
            state.warning = "Microphone unavailable".into()
        }
    }
    #[cfg(test)]
    let samples = sample_media(&room, &d).await?;
    if !cfg!(test) && video && toggle(&room, &mut camera, false, &d).await.is_err() {
        d.lock().unwrap().warning = "Camera could not start.".into()
    }
    loop {
        tokio::select! {
        action=rx.recv()=>{
        d.lock().unwrap().warning.clear();
        let result=match action{
        Some(Control::Mute)=>{if let Some(m)=&mic{if m.is_muted(){m.unmute()}else{m.mute()}d.lock().unwrap().muted=m.is_muted();Ok(())}else{Err(anyhow!("Microphone unavailable."))}},
        Some(Control::Camera)=>toggle(&room,&mut camera,false,&d).await,
        Some(Control::Share)=>toggle(&room,&mut sharing,true,&d).await,
        Some(Control::Input(i))=>audio.as_ref().ok_or(anyhow!("No microphone"))?.switch_recording_device_by_index(i).map_err(Into::into),
        Some(Control::Output(i))=>audio.as_ref().ok_or(anyhow!("No speaker"))?.switch_playout_device_by_index(i).map_err(Into::into),
        Some(Control::End)|None=>break,
        };
        if result.is_err(){d.lock().unwrap().warning="Could not change that device.".into()}
        },
        event=events.recv()=>{
        match event{
        Some(RoomEvent::Disconnected{..})|None=>break,
        Some(RoomEvent::Reconnecting)=>d.lock().unwrap().status="Reconnecting…".into(),
        Some(RoomEvent::Reconnected)=>d.lock().unwrap().status="Connected".into(),
        #[cfg(test)]
        Some(RoomEvent::TrackSubscribed{track:RemoteTrack::Audio(t),..})=>{
        let disp=d.clone();
        streams.insert(t.sid().to_string(),tokio::spawn(async move{
        let mut stream=livekit::webrtc::audio_stream::native::NativeAudioStream::new(t.rtc_track(),48000,1);
        while let Some(sample)=stream.next().await{
        if sample.data.iter().any(|x|*x!=0){disp.lock().unwrap().received_audio+=1;}
        }
        }));
        }
        Some(RoomEvent::TrackSubscribed{track:RemoteTrack::Video(t),participant,..})=>{
        streams.insert(t.sid().to_string(),tokio::spawn(receive_video(t,participant.name(),d.clone())));
        }
        Some(RoomEvent::TrackUnsubscribed{track,..})=>{
        let id=track.sid().to_string();if let Some(task)=streams.remove(&id){task.abort()} d.lock().unwrap().frames.remove(&id);
        }
        _=>{}
        }
        d.lock().unwrap().names=room.remote_participants().values().map(|p|p.name()).collect();
        }
        }
    }
    #[cfg(test)]
    samples.abort();
    for task in streams.into_values() {
        task.abort()
    }
    drop(camera);
    drop(sharing);
    let _ = room.close().await;
    Ok(())
}
impl Session {
    pub fn start(
        id: String,
        url: String,
        token: String,
        video: bool,
        events: std::sync::mpsc::Sender<crate::Event>,
    ) -> Result<Self> {
        ensure!(
            url.starts_with("wss://") || cfg!(test) && url.starts_with("ws://"),
            "Call service unavailable."
        );
        let (control, rx) = mpsc::unbounded_channel();
        let d = Shared::default();
        d.lock().unwrap().status = "Connecting…".into();
        let _ = events.send(crate::Event::Connected(id.clone(), d.clone()));
        let room = id.clone();
        tokio::spawn(async move {
            let success = participate(&url, &token, video, rx, d).await.is_ok();
            let _ = events.send(crate::Event::Left(room, success));
        });
        Ok(Self { id, control })
    }
}

#[cfg(test)]
async fn sample_media(room: &Room, d: &Shared) -> Result<tokio::task::JoinHandle<()>> {
    use livekit::webrtc::{
        audio_frame::AudioFrame,
        audio_source::{native::NativeAudioSource, RtcAudioSource},
    };
    let audio = NativeAudioSource::new(Default::default(), 48000, 1, 100);
    let track =
        LocalAudioTrack::create_audio_track("test-input", RtcAudioSource::Native(audio.clone()));
    room.local_participant()
        .publish_track(
            LocalTrack::Audio(track),
            TrackPublishOptions {
                source: TrackSource::Microphone,
                ..Default::default()
            },
        )
        .await?;
    let src = NativeVideoSource::new(
        VideoResolution {
            width: 320,
            height: 240,
        },
        false,
    );
    let track =
        LocalVideoTrack::create_video_track("test-camera", RtcVideoSource::Native(src.clone()));
    room.local_participant()
        .publish_track(
            LocalTrack::Video(track),
            TrackPublishOptions {
                source: TrackSource::Camera,
                ..Default::default()
            },
        )
        .await?;
    let display = d.clone();
    Ok(tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_millis(10));
        for i in 0..4500 {
            tick.tick().await;
            let mut sample = AudioFrame::new(48000, 1, 480);
            for (j, value) in sample.data.to_mut().iter_mut().enumerate() {
                *value = if j % 120 < 60 { 1900 } else { -1900 }
            }
            if audio.capture_frame(&sample).await.is_err() {
                break;
            }
            if i % 5 == 0 {
                let mut rgba = vec![255; 320 * 240 * 4];
                for (x, p) in rgba.chunks_exact_mut(4).enumerate() {
                    p[0] = ((x % 320 + i) % 85) as u8;
                    p[1] = 150 + (i % 100) as u8;
                    p[2] = 90
                }
                frame(&src, &display, false, 320, 240, 1280, &rgba);
            }
        }
    }))
}
