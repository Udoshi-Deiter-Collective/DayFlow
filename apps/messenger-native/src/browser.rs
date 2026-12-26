use anyhow::{anyhow, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as URL, Engine};
use sha2::{Digest, Sha256};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    time::{timeout, Duration},
};
pub async fn start() -> Result<(String, String)> {
    let (url, receiver) = begin(crate::service::BASE).await?;
    open::that_detached(url).map_err(|_| anyhow!("Open your default browser and try again."))?;
    receiver.wait().await
}
pub struct Receiver {
    listener: TcpListener,
    state: String,
    verifier: String,
}
pub async fn begin(base: &str) -> Result<(String, Receiver)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let verifier = URL.encode(rand::random::<[u8; 32]>());
    let challenge = URL.encode(Sha256::digest(verifier.as_bytes()));
    let state = URL.encode(rand::random::<[u8; 32]>());
    Ok((
        format!("{base}/v1/auth/desktop?port={port}&state={state}&challenge={challenge}"),
        Receiver {
            listener,
            state,
            verifier,
        },
    ))
}
impl Receiver {
    pub async fn wait(self) -> Result<(String, String)> {
        timeout(Duration::from_secs(180),async{
 loop{
 let (mut socket,_)=self.listener.accept().await?;
 let mut header=String::new();
 let mut reader=BufReader::new((&mut socket).take(8192));
 let read=async{
 loop{
 if reader.read_line(&mut header).await?==0{return Ok::<_,std::io::Error>(false)}
 if header.ends_with("\r\n\r\n"){return Ok(true)}
 }};
 if !matches!(timeout(Duration::from_secs(2),read).await,Ok(Ok(true))){continue}
 let prefix=format!("GET /callback?state={}&code=",self.state);
 let code=header.lines().next().and_then(|l|l.strip_prefix(&prefix)).and_then(|l|l.strip_suffix(" HTTP/1.1"));
 let host=format!("Host: {}",self.listener.local_addr()?);
 if !header.lines().any(|h|h.eq_ignore_ascii_case(&host)){continue}
 let Some(code)=code.filter(|s|s.len()==43&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_'))else{continue};
 let _=socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\n\r\n<!doctype html><title>DayFlow Messenger</title><body style='background:#111214;color:#f3f4f6;font:18px system-ui;text-align:center;padding:14vh'><h2>Return to DayFlow Messenger</h2>You can close this tab.</body>").await;
 return Ok((code.to_owned(),self.verifier))
 }
 }).await.map_err(|_|anyhow!("Sign-in timed out. Try again."))?
    }
}
