use super::*;
use matrix_sdk::{
    encryption::verification::{
        SasVerification, VerificationRequest as Request, VerificationRequestState as State,
    },
    ruma::events::key::verification::request::ToDeviceKeyVerificationRequestEvent,
    Client as Sdk,
};

#[derive(Default)]
pub(super) struct Keys {
    incoming: Arc<std::sync::Mutex<Option<Request>>>,
    current: Option<Request>,
    sas: Option<SasVerification>,
    confirmed: bool,
}

impl Keys {
    pub(super) fn listen(&self, client: &Sdk, events: mpsc::Sender<Event>) {
        let inbox = self.incoming.clone();
        client.add_event_handler(move |event: ToDeviceKeyVerificationRequestEvent, c: Sdk| {
            let inbox = inbox.clone();
            let events = events.clone();
            async move {
                if c.user_id() != Some(&event.sender) {
                    return;
                }
                if let Some(request) = c
                    .encryption()
                    .get_verification_request(&event.sender, event.content.transaction_id.as_str())
                    .await
                {
                    if request.is_self_verification()
                        && !request.we_started()
                        && !request.is_passive()
                    {
                        *inbox.lock().unwrap() = Some(request);
                        let _ = events.send(Event::Approval);
                    }
                }
            }
        });
    }
    pub(super) async fn run(&mut self, c: &Sdk, action: &str, input: &str) -> Result<V> {
        let e = c.encryption();
        let backup = e.backups();
        let mut out = json!({});
        match action {
            "recover" => {
                e.recovery().recover(input.trim()).await?;
                ensure!(backup.are_enabled().await, "Backup unavailable");
            }
            "generate" => {
                ensure!(
                    backup.are_enabled().await
                        && backup.fetch_exists_on_server().await?
                        && e.cross_signing_status()
                            .await
                            .is_some_and(|v| v.is_complete()),
                    "Missing secrets"
                );
                out["key"] = json!(e.recovery().reset_key().await?);
            }
            "verify" => {
                let me = c.user_id().ok_or(anyhow!("Signed out"))?;
                let identity = e
                    .get_user_identity(me)
                    .await?
                    .ok_or(anyhow!("No identity"))?;
                self.current = Some(identity.request_verification().await?);
                self.sas = None;
                self.confirmed = false;
            }
            "accept" => {
                let req = self
                    .incoming
                    .lock()
                    .unwrap()
                    .take()
                    .ok_or(anyhow!("Expired"))?;
                ensure!(req.is_self_verification() && !req.is_passive(), "Expired");
                req.accept().await?;
                self.current = Some(req);
                self.sas = None;
                self.confirmed = false;
            }
            "match" => {
                let sas = self.sas.as_ref().ok_or(anyhow!("Expired"))?;
                ensure!(
                    sas.is_self_verification() && sas.emoji().is_some(),
                    "Expired"
                );
                sas.confirm().await?;
                self.confirmed = true;
            }
            "cancel" => {
                let other = self.incoming.lock().unwrap().take();
                self.sas = None;
                if let Some(req) = self.current.take().or(other) {
                    req.cancel().await?;
                }
            }
            _ => {}
        }
        if let Some(req) = self.current.clone() {
            if req.is_cancelled() || req.is_passive() || req.is_done() {
                out["result"] = json!(if req.is_done() {
                    "Verified"
                } else {
                    "Verification ended"
                });
                self.sas = None;
                self.current = None;
            } else {
                if self.sas.is_none() {
                    if let State::Transitioned { verification } = req.state() {
                        if let Some(sas) = verification.sas() {
                            if !sas.we_started() {
                                sas.accept().await?;
                            }
                            self.sas = Some(sas);
                        }
                    } else if req.we_started() && req.is_ready() {
                        self.sas = req.start_sas().await?;
                    }
                }
                out["waiting"] = json!(true);
                if let Some(sas) = &self.sas {
                    if let Some(items) = sas.emoji().filter(|_| !self.confirmed) {
                        out["compare"] = json!(items.map(|v| v.description).join("  ·  "));
                    }
                }
                return Ok(out);
            }
        }
        if out["result"] == "Verified" && !backup.are_enabled().await {
            // Secret gossip follows the successful SAS exchange asynchronously.
            for _ in 0..20 {
                tokio::time::sleep(Duration::from_millis(400)).await;
                if backup.are_enabled().await {
                    break;
                }
            }
            if !backup.are_enabled().await {
                out["result"] = json!(
                    "Verified. Waiting for backup access. Check again or enter your recovery key."
                );
            }
        }
        if action == "restore" {
            ensure!(backup.are_enabled().await, "No backup access");
        }
        if action == "recover" || action == "restore" || out["result"] == "Verified" {
            let mut missed = 0;
            if backup.are_enabled().await {
                for room in c.joined_rooms() {
                    if backup
                        .download_room_keys_for_room(room.room_id())
                        .await
                        .is_err()
                    {
                        missed += 1
                    }
                }
                out["result"] = json!(if missed == 0 {
                    "Synced available keys. Return to your chat to read earlier messages."
                } else {
                    "Some conversations could not be restored. Retry recovery."
                });
            }
        }
        out["incoming"] = json!(self
            .incoming
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|r| !r.is_cancelled() && !r.is_done() && !r.is_passive()));
        out["held"] = json!(backup.are_enabled().await);
        out["identity"] = json!(e
            .cross_signing_status()
            .await
            .is_some_and(|v| v.is_complete()));
        out["saved"] = json!(e.secret_storage().is_enabled().await?);
        Ok(out)
    }
}
