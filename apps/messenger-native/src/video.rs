// Only allow local input from this process. A remote filename or URL must never
// become a decoder option or an external resource reference.
use anyhow::{anyhow, Result};
use iced::widget::image::Handle;
use std::{
    io::{Read, Write},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc},
    time::{Duration, Instant},
};

pub struct Video {
    process: Child,
    frames: mpsc::Receiver<Vec<u8>>,
    start: Option<Instant>,
    next: u64,
    pub paused: bool,
    pub id: String,
    pub frame: Option<Handle>,
    pub name: String,
    audio: Option<crate::media::Playback>,
}
fn decoder() -> Result<Command> {
    let exe = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs = vec![std::env::current_exe()?.parent().unwrap().to_owned()];
    #[cfg(unix)]
    dirs.extend(["/usr/bin", "/opt/homebrew/bin", "/usr/local/bin"].map(std::path::PathBuf::from));
    dirs.extend(std::env::split_paths(&path).filter(|p| p.is_absolute()));
    let mut cmd = Command::new(
        dirs.into_iter()
            .map(|p| p.join(exe))
            .find(|p| p.is_file())
            .ok_or(anyhow!("Install FFmpeg for video playback."))?,
    );
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args([
        "-loglevel",
        "error",
        "-threads",
        "2",
        "-protocol_whitelist",
        "cache,pipe",
        "-format_whitelist",
        "mov,matroska,webm,avi,ogg,mpeg,mpegts",
        "-read_ahead_limit",
        "-1",
        "-i",
        "cache:pipe:0",
    ]);
    Ok(cmd)
}
impl Video {
    pub fn new(id: String, name: String, data: Arc<Vec<u8>>) -> Result<Self> {
        let mut process=decoder()?.args(["-an","-vf","fps=25,scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2","-pix_fmt","rgba","-f","rawvideo","pipe:1"])
          .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
        let mut input = process.stdin.take().unwrap();
        let mut output = process.stdout.take().unwrap();
        let (send, frames) = mpsc::sync_channel(3);
        let audio = crate::media::Playback::play((*data).clone()).ok();
        if let Some(play) = &audio {
            play.sink.pause()
        }
        std::thread::spawn(move || {
            let _ = input.write_all(&data);
        });
        std::thread::spawn(move || loop {
            let mut pixels = vec![0; 640 * 360 * 4];
            if output.read_exact(&mut pixels).is_err() || send.send(pixels).is_err() {
                break;
            }
        });
        Ok(Self {
            process,
            frames,
            start: None,
            next: 0,
            paused: false,
            id,
            frame: None,
            name,
            audio,
        })
    }
    pub fn toggle(&mut self) {
        self.paused = !self.paused;
        self.start = None;
        if self.paused {
            if let Some(a) = &self.audio {
                a.sink.pause()
            }
        }
    }
    pub fn tick(&mut self) -> Result<bool> {
        if self.paused {
            return Ok(true);
        }
        while self
            .start
            .is_none_or(|t| t.elapsed().as_millis() >= u128::from(self.next) * 40)
        {
            match self.frames.try_recv() {
                Ok(bytes) => {
                    if self.start.is_none() {
                        self.start = Some(Instant::now() - Duration::from_millis(self.next * 40));
                        if let Some(a) = &self.audio {
                            a.sink.play()
                        }
                    }
                    self.frame = Some(Handle::from_rgba(640, 360, bytes));
                    self.next += 1;
                }
                Err(mpsc::TryRecvError::Empty) => break,
                Err(_) => {
                    anyhow::ensure!(
                        self.next > 0,
                        "Cannot decode this video. Save a copy instead."
                    );
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }
}
impl Drop for Video {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Requires ffmpeg"]
    fn play_video() -> Result<()> {
        let bytes = Command::new("ffmpeg")
            .args([
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=duration=1:size=320x180:rate=25",
                "-c:v",
                "libvpx",
                "-f",
                "webm",
                "pipe:1",
            ])
            .output()?
            .stdout;
        let mut video = Video::new("demo".into(), "test.webm".into(), Arc::new(bytes))?;
        let start = Instant::now();
        while video.tick()? {
            anyhow::ensure!(start.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(video.next, 25);
        Ok(())
    }
}
