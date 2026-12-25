import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { setGlanceHubSurface } from '../glance/glanceSurfaceContext';
import { Icon } from '../ui/Icon';
import { resolveServiceLogoId, ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import { EmailHtmlFrame } from './EmailHtmlFrame';
import {
  downloadEmailAttachment,
  fetchGoogleGmailBody,
  fetchImapMailBody,
  fetchMicrosoftMailBody,
  type GoogleHubStatus,
  type HubCalendarEvent,
  type HubEmailBody,
  type HubEmailItem,
  type HubMailAction,
  type HubMailFolder,
  type ImapHubStatus,
  type MicrosoftHubStatus,
  type OutgoingEmailAttachment,
  performGoogleGmailAction,
  performImapMailAction,
  performMicrosoftMailAction,
  sendGoogleGmail,
  sendImapMail,
  sendMicrosoftMail,
  startGoogleConnect,
  startMicrosoftConnect,
} from './hubApi';
import {
  buildProviderComposeUrl,
  classifyEmail,
  EMAIL_TEMPLATES,
  type EmailDraftModel,
  type EmailTemplateId,
  extractMeetingLinkFromText,
  formatAttachmentSize,
  formatRelativeEmailTime,
  htmlToPlainText,
  parseSender,
  renderReactEmailHtml,
  renderReactEmailPlainText,
  type SmartMailBucket,
  sanitizeEmailHtml,
  suggestFreeTimeSlots,
} from './hubStudioUtils';

export interface MailComposeSeed {
  readonly to?: string;
  readonly subject?: string;
  readonly heading?: string;
  readonly body?: string;
  readonly template?: EmailTemplateId;
  readonly provider?: 'gmail' | 'outlook' | 'imap';
  readonly imapAccountId?: string;
  readonly threadId?: string;
  readonly inReplyTo?: string;
  readonly key: number;
}

export interface MailStudioProps {
  readonly emails: readonly HubEmailItem[];
  readonly calendarEvents: readonly HubCalendarEvent[];
  readonly googleStatus: GoogleHubStatus;
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly imapStatus: ImapHubStatus;
  readonly gmailUnread: number;
  readonly outlookUnread: number;
  readonly imapUnreadByAccount: Readonly<Record<string, number>>;
  readonly activeFolder: HubMailFolder;
  readonly onChangeFolder: (folder: HubMailFolder) => void;
  readonly loading: boolean;
  readonly masked: boolean;
  readonly accessToken: string | null;
  readonly initialSelectedId?: string | null;
  readonly composeSeed?: MailComposeSeed | null;
  readonly onRefresh: () => void;
  readonly onSaveBookmark: (msg: HubEmailItem) => void;
  readonly onOpenGlancePrompt: (prompt: string) => void;
  readonly onOpenConnections: (section: 'google' | 'microsoft' | 'imap') => void;
  /** Open the Notebook page about this item, starting one if there is none. */
  readonly onTakeNotes: (email: HubEmailItem) => void;
}

type ReaderRenderMode = 'rich' | 'reader' | 'text';
type ReaderViewport = 'desktop' | 'mobile';
type ComposePreviewTab = 'desktop' | 'mobile' | 'text' | 'html';

interface LocalMsgPatch {
  readonly unread?: boolean;
  readonly starred?: boolean;
  readonly archived?: boolean;
}

const BUCKET_META: ReadonlyArray<{
  readonly id: SmartMailBucket;
  readonly label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'priority', label: 'Priority' },
  { id: 'action', label: 'Action' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'updates', label: 'Updates' },
];

const FOLDER_META: ReadonlyArray<{
  readonly id: HubMailFolder;
  readonly label: string;
  readonly icon: 'inbox' | 'mail' | 'star' | 'send';
}> = [
  { id: 'inbox', label: 'Inbox', icon: 'inbox' },
  { id: 'unread', label: 'Unread', icon: 'mail' },
  { id: 'starred', label: 'Starred', icon: 'star' },
  { id: 'sent', label: 'Sent', icon: 'send' },
];

const MAX_ATTACHMENTS = 8;
const MAX_ATTACHMENT_TOTAL_BYTES = 10 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function createDefaultDraft(
  provider: 'gmail' | 'outlook',
  templateId: EmailTemplateId = 'clean-note',
  signature = '',
): EmailDraftModel {
  const tpl = EMAIL_TEMPLATES.find((t) => t.id === templateId) ?? EMAIL_TEMPLATES[0]!;
  return {
    provider,
    to: '',
    subject: '',
    preheader: '',
    template: tpl.id,
    heading: tpl.defaultHeading,
    body: tpl.defaultBody,
    ctaLabel: tpl.defaultCtaLabel,
    ctaUrl: '',
    signature,
  };
}

export function MailStudio({
  emails,
  calendarEvents,
  googleStatus,
  microsoftStatus,
  imapStatus,
  gmailUnread,
  outlookUnread,
  imapUnreadByAccount,
  activeFolder,
  onChangeFolder,
  loading,
  masked,
  accessToken,
  initialSelectedId = null,
  composeSeed = null,
  onRefresh,
  onSaveBookmark,
  onOpenGlancePrompt,
  onOpenConnections,
  onTakeNotes,
}: MailStudioProps): JSX.Element {
  const hasGmail = googleStatus.connected && googleStatus.gmail;
  const hasOutlook = microsoftStatus.connected && microsoftStatus.mail;
  const imapAccounts = imapStatus.accounts;
  const hasAnyMail = hasGmail || hasOutlook || imapAccounts.length > 0;
  const defaultProvider: 'gmail' | 'outlook' = hasGmail ? 'gmail' : 'outlook';
  const defaultSendTarget: string = hasGmail
    ? 'gmail'
    : hasOutlook
      ? 'outlook'
      : imapAccounts[0]
        ? `imap:${imapAccounts[0].id}`
        : 'gmail';
  const totalImapUnread = useMemo(
    () => Object.values(imapUnreadByAccount).reduce((s, n) => s + n, 0),
    [imapUnreadByAccount],
  );
  const defaultSignature = useMemo(() => {
    const email = googleStatus.email || microsoftStatus.email || imapAccounts[0]?.email || '';
    return email ? `Best,\n${email}` : 'Best,';
  }, [googleStatus.email, microsoftStatus.email, imapAccounts]);

  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [bucketFilter, setBucketFilter] = useState<SmartMailBucket>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [localPatches, setLocalPatches] = useState<Record<string, LocalMsgPatch>>({});
  const [showDismissed, setShowDismissed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [upgradingProvider, setUpgradingProvider] = useState<'google' | 'microsoft' | null>(null);

  // Reader state
  const [renderMode, setRenderMode] = useState<ReaderRenderMode>('rich');
  const [readerViewport, setReaderViewport] = useState<ReaderViewport>('desktop');
  const [readerSurface, setReaderSurface] = useState<'glass' | 'paper'>('paper');
  const [allowRemoteImages, setAllowRemoteImages] = useState(true);
  const [quickReplyText, setQuickReplyText] = useState('');
  const [bodyCache, setBodyCache] = useState<Record<string, HubEmailBody>>({});
  const [bodyLoadingKey, setBodyLoadingKey] = useState<string | null>(null);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Compose Studio (React Email) state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composePreviewTab, setComposePreviewTab] = useState<ComposePreviewTab>('desktop');
  const [composeSendTarget, setComposeSendTarget] = useState<string>(defaultSendTarget);
  const [draft, setDraft] = useState<EmailDraftModel>(() =>
    createDefaultDraft(defaultProvider, 'clean-note', defaultSignature),
  );
  const [replyMeta, setReplyMeta] = useState<{ threadId?: string; inReplyTo?: string }>({});
  const [attachments, setAttachments] = useState<readonly OutgoingEmailAttachment[]>([]);
  const [dragOverCompose, setDragOverCompose] = useState(false);
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const composeFileInputRef = useRef<HTMLInputElement | null>(null);
  const quickReplyFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialSelectedId) {
      setSelectedId(initialSelectedId);
      setComposeOpen(false);
    }
  }, [initialSelectedId]);

  useEffect(() => {
    if (!composeSeed) return;
    const tplId = composeSeed.template ?? 'meeting-followup';
    const target =
      composeSeed.provider === 'imap' && composeSeed.imapAccountId
        ? `imap:${composeSeed.imapAccountId}`
        : composeSeed.provider === 'outlook'
          ? 'outlook'
          : composeSeed.provider === 'gmail'
            ? 'gmail'
            : defaultSendTarget;
    setComposeSendTarget(target);
    setDraft({
      provider: composeSeed.provider === 'outlook' ? 'outlook' : defaultProvider,
      to: composeSeed.to ?? '',
      subject: composeSeed.subject ?? '',
      preheader: '',
      template: tplId,
      heading: composeSeed.heading ?? '',
      body: composeSeed.body ?? '',
      ctaLabel: '',
      ctaUrl: '',
      signature: defaultSignature,
    });
    setReplyMeta({
      ...(composeSeed.threadId ? { threadId: composeSeed.threadId } : {}),
      ...(composeSeed.inReplyTo ? { inReplyTo: composeSeed.inReplyTo } : {}),
    });
    setAttachments([]);
    setComposeOpen(true);
  }, [composeSeed, defaultProvider, defaultSendTarget, defaultSignature]);

  const enrichedEmails = useMemo(
    () =>
      emails.map((raw) => {
        const key =
          raw.source === 'imap'
            ? `imap:${raw.accountId ?? ''}:${raw.id}`
            : `${raw.source}:${raw.id}`;
        const patch = localPatches[key];
        const msg: HubEmailItem = patch
          ? {
              ...raw,
              ...(patch.unread !== undefined ? { unread: patch.unread } : {}),
              ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
            }
          : raw;
        return {
          msg,
          archived: Boolean(patch?.archived),
          sender: parseSender(msg.from),
          bucket: classifyEmail(msg),
          key,
        };
      }),
    [emails, localPatches],
  );

  const matchesAccountFilter = useCallback(
    (msg: HubEmailItem): boolean => {
      if (accountFilter === 'all') return true;
      if (accountFilter === 'gmail' || accountFilter === 'outlook') {
        return msg.source === accountFilter;
      }
      if (accountFilter.startsWith('imap:')) {
        return msg.source === 'imap' && msg.accountId === accountFilter.slice(5);
      }
      return true;
    },
    [accountFilter],
  );

  const archivedCount = useMemo(
    () => enrichedEmails.filter((e) => e.archived).length,
    [enrichedEmails],
  );

  const visibleEmails = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedEmails.filter(({ msg, archived, sender, bucket }) => {
      if (!showDismissed && archived) return false;
      if (!matchesAccountFilter(msg)) return false;
      if (bucketFilter !== 'all' && bucket !== bucketFilter) return false;
      if (!q) return true;
      return (
        msg.subject.toLowerCase().includes(q) ||
        msg.from.toLowerCase().includes(q) ||
        sender.name.toLowerCase().includes(q) ||
        msg.snippet.toLowerCase().includes(q)
      );
    });
  }, [enrichedEmails, showDismissed, matchesAccountFilter, bucketFilter, searchQuery]);

  const bucketCounts = useMemo(() => {
    const counts: Record<SmartMailBucket, number> = {
      all: 0,
      priority: 0,
      action: 0,
      meetings: 0,
      updates: 0,
    };
    for (const { msg, archived, bucket } of enrichedEmails) {
      if (!showDismissed && archived) continue;
      if (!matchesAccountFilter(msg)) continue;
      counts.all += 1;
      counts[bucket] += 1;
    }
    return counts;
  }, [enrichedEmails, showDismissed, matchesAccountFilter]);

  const selectedEntry = useMemo(() => {
    if (visibleEmails.length === 0) return null;
    if (selectedId) {
      const exact = visibleEmails.find((e) => e.msg.id === selectedId || e.key === selectedId);
      if (exact) return exact;
    }
    return visibleEmails[0] ?? null;
  }, [visibleEmails, selectedId]);

  const selectedMsg = selectedEntry?.msg ?? null;
  const selectedKey = selectedEntry?.key ?? null;

  useEffect(() => {
    setGlanceHubSurface({
      selectedEmail:
        !masked && selectedMsg
          ? {
              id: selectedMsg.id,
              subject: selectedMsg.subject,
              from: selectedMsg.from,
              ...(selectedMsg.snippet ? { snippet: selectedMsg.snippet.slice(0, 220) } : {}),
              ...(selectedMsg.date ? { date: selectedMsg.date } : {}),
              source: selectedMsg.source,
            }
          : null,
    });
  }, [masked, selectedMsg]);

  useEffect(
    () => () => {
      setGlanceHubSurface({ selectedEmail: null });
    },
    [],
  );

  // On-demand full HTML body fetch for Outlook, Gmail, and connected IMAP accounts
  useEffect(() => {
    if (!selectedMsg || !selectedKey) {
      setBodyError(null);
      return;
    }
    if (selectedMsg.source === 'gmail' && !googleStatus.gmailFull) {
      setBodyError(null);
      return;
    }
    if (bodyCache[selectedKey]) {
      setBodyError(null);
      return;
    }
    let cancelled = false;
    setBodyLoadingKey(selectedKey);
    setBodyError(null);
    const req =
      selectedMsg.source === 'outlook'
        ? fetchMicrosoftMailBody(accessToken, selectedMsg.id)
        : selectedMsg.source === 'imap'
          ? fetchImapMailBody(accessToken, {
              accountId: selectedMsg.accountId ?? '',
              uid: selectedMsg.id,
              folder: selectedMsg.folder ?? 'INBOX',
            })
          : fetchGoogleGmailBody(accessToken, selectedMsg.id);
    void req.then((res) => {
      if (cancelled) return;
      setBodyLoadingKey((cur) => (cur === selectedKey ? null : cur));
      if (res.ok) {
        setBodyCache((prev) => ({ ...prev, [selectedKey]: res.body }));
      } else {
        setBodyError(res.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedMsg, selectedKey, accessToken, bodyCache, googleStatus.gmailFull]);

  const triggerUpgradeOAuth = async (provider: 'google' | 'microsoft'): Promise<void> => {
    setUpgradingProvider(provider);
    const res =
      provider === 'google'
        ? await startGoogleConnect(accessToken, {
            calendar: true,
            gmail: true,
            drive: googleStatus.drive,
            classroom: googleStatus.classroom,
            returnTo: 'hub',
          })
        : await startMicrosoftConnect(accessToken, {
            mail: true,
            calendar: true,
            drive: microsoftStatus.drive,
            teams: microsoftStatus.teams,
          });
    setUpgradingProvider(null);
    if (res.authUrl) {
      window.location.assign(res.authUrl);
      return;
    }
    showToast(res.error ?? `Could not reconnect ${provider === 'google' ? 'Google' : 'Microsoft'}`);
  };

  const runMailAction = useCallback(
    async (msg: HubEmailItem, key: string, action: HubMailAction): Promise<void> => {
      const canSyncProvider =
        msg.source === 'imap'
          ? Boolean(msg.accountId)
          : msg.source === 'gmail'
            ? googleStatus.gmailFull
            : microsoftStatus.mailWrite;

      // Apply optimistic local patch immediately for instant Zero-like responsiveness
      setLocalPatches((prev) => {
        const cur = prev[key] ?? {};
        const next: LocalMsgPatch =
          action === 'markRead'
            ? { ...cur, unread: false }
            : action === 'markUnread'
              ? { ...cur, unread: true }
              : action === 'star'
                ? { ...cur, starred: true }
                : action === 'unstar'
                  ? { ...cur, starred: false }
                  : { ...cur, archived: true };
        return { ...prev, [key]: next };
      });

      if (!canSyncProvider) {
        const label =
          action === 'archive' || action === 'trash'
            ? 'Triaged locally (reconnect provider to sync back)'
            : 'Updated locally (reconnect provider to sync back)';
        showToast(label);
        return;
      }

      setActionBusy(true);
      const res =
        msg.source === 'imap'
          ? await performImapMailAction(accessToken, {
              accountId: msg.accountId ?? '',
              uid: msg.id,
              folder: msg.folder ?? 'INBOX',
              action,
            })
          : msg.source === 'gmail'
            ? await performGoogleGmailAction(accessToken, msg.id, action)
            : await performMicrosoftMailAction(accessToken, msg.id, action);
      setActionBusy(false);

      if (!res.ok) {
        showToast(res.error);
        return;
      }

      const verb =
        action === 'markRead'
          ? 'Marked read'
          : action === 'markUnread'
            ? 'Marked unread'
            : action === 'star'
              ? 'Starred'
              : action === 'unstar'
                ? 'Removed star'
                : action === 'archive'
                  ? 'Archived'
                  : 'Moved to trash';
      const providerName =
        msg.source === 'imap'
          ? (msg.accountLabel ?? 'IMAP mailbox')
          : msg.source === 'gmail'
            ? 'Gmail'
            : 'Outlook';
      showToast(`${verb} in ${providerName}`);
    },
    [accessToken, googleStatus.gmailFull, microsoftStatus.mailWrite],
  );

  const selectedBody = selectedKey ? (bodyCache[selectedKey] ?? null) : null;

  const addAttachmentFiles = useCallback(
    async (fileList: FileList | readonly File[]): Promise<void> => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      let currentBytes = attachments.reduce((sum, a) => sum + a.size, 0);
      let currentCount = attachments.length;
      const added: OutgoingEmailAttachment[] = [];

      for (const file of incoming) {
        if (currentCount >= MAX_ATTACHMENTS) {
          showToast(`Maximum ${MAX_ATTACHMENTS} attachments per email`);
          break;
        }
        if (file.size === 0) {
          showToast(`Skipped empty file "${file.name}"`);
          continue;
        }
        if (currentBytes + file.size > MAX_ATTACHMENT_TOTAL_BYTES) {
          showToast(`"${file.name}" exceeds the 10 MB total attachment limit`);
          continue;
        }
        try {
          const contentBase64 = await readFileAsBase64(file);
          added.push({
            id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            filename: file.name,
            contentType: file.type || 'application/octet-stream',
            contentBase64,
            size: file.size,
          });
          currentBytes += file.size;
          currentCount += 1;
        } catch {
          showToast(`Could not read "${file.name}"`);
        }
      }

      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added]);
        showToast(
          added.length === 1
            ? `Attached "${added[0]?.filename}" (${formatAttachmentSize(added[0]?.size ?? 0)})`
            : `Attached ${added.length} files`,
        );
      }
    },
    [attachments],
  );

  const openReplyFor = useCallback(
    (msg: HubEmailItem, inlineText = '', initialFiles?: FileList | null): void => {
      const sender = parseSender(msg.from);
      const subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
      if (msg.source === 'imap' && msg.accountId) {
        setComposeSendTarget(`imap:${msg.accountId}`);
      } else {
        setComposeSendTarget(msg.source === 'outlook' ? 'outlook' : 'gmail');
      }
      setDraft({
        provider: msg.source === 'outlook' ? 'outlook' : 'gmail',
        to: sender.email || msg.from,
        subject,
        preheader: '',
        template: 'crisp-reply',
        heading: '',
        body:
          inlineText.trim() ||
          `Hi ${sender.name.split(' ')[0] ?? 'there'},\n\nThanks for reaching out regarding "${msg.subject}".\n\n`,
        ctaLabel: '',
        ctaUrl: '',
        signature: defaultSignature,
      });
      setReplyMeta({
        ...(msg.threadId ? { threadId: msg.threadId } : {}),
        ...(selectedBody?.messageIdHeader || msg.messageIdHeader
          ? { inReplyTo: selectedBody?.messageIdHeader || msg.messageIdHeader }
          : {}),
      });
      setAttachments([]);
      setQuickReplyText('');
      setComposeOpen(true);
      if (initialFiles && initialFiles.length > 0) {
        void addAttachmentFiles(initialFiles);
      }
    },
    [addAttachmentFiles, defaultSignature, selectedBody?.messageIdHeader],
  );

  // Zero-style keyboard navigation (j/k, r, c, e, u, s, /, ?)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        if (e.key === 'Escape') target.blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'c') {
        e.preventDefault();
        setComposeSendTarget(defaultSendTarget);
        setDraft(createDefaultDraft(defaultProvider, 'clean-note', defaultSignature));
        setReplyMeta({});
        setAttachments([]);
        setComposeOpen(true);
        return;
      }
      if (k === 'escape') {
        setComposeOpen(false);
        setShortcutsOpen(false);
        return;
      }
      if (composeOpen || visibleEmails.length === 0) return;

      const curIndex = selectedEntry
        ? visibleEmails.findIndex((x) => x.key === selectedEntry.key)
        : 0;
      if (k === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = visibleEmails[Math.min(visibleEmails.length - 1, Math.max(0, curIndex) + 1)];
        if (next) setSelectedId(next.key);
      } else if (k === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = visibleEmails[Math.max(0, curIndex - 1)];
        if (prev) setSelectedId(prev.key);
      } else if (k === 'r' && selectedMsg) {
        e.preventDefault();
        openReplyFor(selectedMsg);
      } else if (k === 'u' && selectedMsg && selectedKey) {
        e.preventDefault();
        void runMailAction(
          selectedMsg,
          selectedKey,
          selectedMsg.unread ? 'markRead' : 'markUnread',
        );
      } else if (k === 's' && selectedMsg && selectedKey) {
        e.preventDefault();
        void runMailAction(selectedMsg, selectedKey, selectedMsg.starred ? 'unstar' : 'star');
      } else if (k === 'e' && selectedMsg && selectedKey) {
        e.preventDefault();
        void runMailAction(selectedMsg, selectedKey, 'archive');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    composeOpen,
    defaultProvider,
    defaultSendTarget,
    defaultSignature,
    openReplyFor,
    runMailAction,
    selectedEntry,
    selectedKey,
    selectedMsg,
    visibleEmails,
  ]);

  const readerSanitizedHtml = useMemo(() => {
    if (!selectedBody || selectedBody.contentType !== 'html') return '';
    return sanitizeEmailHtml(selectedBody.content);
  }, [selectedBody]);

  const plainTextBody = useMemo(() => {
    if (!selectedBody) return '';
    if (selectedBody.plainText?.trim()) return selectedBody.plainText;
    return selectedBody.contentType === 'html'
      ? htmlToPlainText(selectedBody.content)
      : selectedBody.content;
  }, [selectedBody]);

  const renderedComposeHtml = useMemo(() => renderReactEmailHtml(draft), [draft]);
  const renderedComposePlain = useMemo(() => renderReactEmailPlainText(draft), [draft]);
  const freeSlots = useMemo(() => suggestFreeTimeSlots(calendarEvents, 4), [calendarEvents]);

  const selectedImapSender = useMemo(
    () =>
      composeSendTarget.startsWith('imap:')
        ? (imapAccounts.find((a) => a.id === composeSendTarget.slice(5)) ?? null)
        : null,
    [composeSendTarget, imapAccounts],
  );

  const canDirectSend = selectedImapSender
    ? true
    : composeSendTarget === 'outlook'
      ? microsoftStatus.mailSend
      : googleStatus.gmailSend;

  const handleDirectSend = async (): Promise<void> => {
    if (!draft.to.trim() || !draft.subject.trim()) {
      showToast('Enter a recipient email and subject before sending');
      return;
    }
    setSending(true);
    const outgoingAtts = attachments.map((a) => ({
      filename: a.filename,
      contentType: a.contentType,
      contentBase64: a.contentBase64,
    }));
    const res = selectedImapSender
      ? await sendImapMail(accessToken, {
          accountId: selectedImapSender.id,
          to: draft.to.trim(),
          subject: draft.subject.trim(),
          text: renderedComposePlain,
          html: renderedComposeHtml,
          ...(replyMeta.inReplyTo ? { inReplyTo: replyMeta.inReplyTo } : {}),
          ...(outgoingAtts.length > 0 ? { attachments: outgoingAtts } : {}),
        })
      : composeSendTarget === 'outlook'
        ? await sendMicrosoftMail(accessToken, {
            to: draft.to.trim(),
            subject: draft.subject.trim(),
            text: renderedComposePlain,
            html: renderedComposeHtml,
            ...(outgoingAtts.length > 0 ? { attachments: outgoingAtts } : {}),
          })
        : await sendGoogleGmail(accessToken, {
            to: draft.to.trim(),
            subject: draft.subject.trim(),
            text: renderedComposePlain,
            html: renderedComposeHtml,
            ...(replyMeta.threadId ? { threadId: replyMeta.threadId } : {}),
            ...(replyMeta.inReplyTo ? { inReplyTo: replyMeta.inReplyTo } : {}),
            ...(outgoingAtts.length > 0 ? { attachments: outgoingAtts } : {}),
          });
    setSending(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    const attSuffix =
      outgoingAtts.length > 0
        ? ` with ${outgoingAtts.length} ${outgoingAtts.length === 1 ? 'attachment' : 'attachments'}`
        : '';
    const viaLabel = selectedImapSender
      ? selectedImapSender.label
      : composeSendTarget === 'outlook'
        ? 'Outlook'
        : 'Gmail';
    showToast(`Sent via ${viaLabel}${attSuffix}`);
    setComposeOpen(false);
    setReplyMeta({});
    setAttachments([]);
    onRefresh();
  };

  const handleDownloadAttachment = async (att: {
    id: string;
    name: string;
    mimeType: string;
  }): Promise<void> => {
    if (!selectedMsg) return;
    setDownloadingAttId(att.id);
    const res = await downloadEmailAttachment(accessToken, {
      source: selectedMsg.source,
      messageId: selectedMsg.id,
      attachmentId: att.id,
      filename: att.name,
      mimeType: att.mimeType,
      ...(selectedMsg.accountId ? { accountId: selectedMsg.accountId } : {}),
      ...(selectedMsg.folder ? { folder: selectedMsg.folder } : {}),
    });
    setDownloadingAttId((cur) => (cur === att.id ? null : cur));
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    showToast(`Downloaded "${att.name}"`);
  };

  const totalAttachedBytes = useMemo(
    () => attachments.reduce((sum, a) => sum + a.size, 0),
    [attachments],
  );

  const handleCopyRichEmail = async (): Promise<void> => {
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const htmlBlob = new Blob([renderedComposeHtml], { type: 'text/html' });
        const textBlob = new Blob([renderedComposePlain], { type: 'text/plain' });
        await navigator.clipboard.write([
          new ClipboardItem({ 'text/html': htmlBlob, 'text/plain': textBlob }),
        ]);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(renderedComposeHtml);
      }
      showToast('Copied rich React-Email HTML — paste directly into Gmail or Outlook');
    } catch {
      showToast('Could not access clipboard');
    }
  };

  const handleCopyPlainEmail = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(renderedComposePlain);
      showToast('Copied clean plain-text email');
    } catch {
      showToast('Could not access clipboard');
    }
  };

  const handleInsertFreeSlots = (): void => {
    if (freeSlots.length === 0) {
      showToast('No upcoming free windows found — connect a calendar first');
      return;
    }
    const block = `\nOpen times on my calendar:\n${freeSlots.map((s) => `• ${s.label}`).join('\n')}\n`;
    setDraft((prev) => ({
      ...prev,
      body: `${prev.body.trimEnd()}\n${block}`,
    }));
    showToast(`Inserted ${freeSlots.length} open slots from your live calendar`);
  };

  const applyTemplate = (tplId: EmailTemplateId): void => {
    const tpl = EMAIL_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setDraft((prev) => ({
      ...prev,
      template: tpl.id,
      heading: tpl.defaultHeading,
      body:
        tpl.id === 'schedule-proposal' && freeSlots.length > 0
          ? `Would love to connect briefly this week. Here are open windows from my live calendar:\n\n${freeSlots.map((s) => `• ${s.label}`).join('\n')}\n\nLet me know which works best and I will send the invite.`
          : tpl.defaultBody,
      ctaLabel: tpl.defaultCtaLabel,
    }));
  };

  const detectedMeetingLink = selectedMsg
    ? extractMeetingLinkFromText(`${selectedMsg.snippet} ${plainTextBody}`)
    : '';

  const needsGmailUpgrade = selectedMsg?.source === 'gmail' && hasGmail && !googleStatus.gmailFull;

  return (
    <section className="df-mail-studio" aria-label="Zero Mail and React Email Studio">
      {/* Pane 1: Zero Mail Rail */}
      <aside className="df-mail-rail">
        <button
          type="button"
          className="df-bento-cta df-mail-compose-btn"
          onClick={() => {
            setComposeSendTarget(defaultSendTarget);
            setDraft(createDefaultDraft(defaultProvider, 'clean-note', defaultSignature));
            setReplyMeta({});
            setAttachments([]);
            setComposeOpen(true);
          }}
        >
          <Icon name="send" size={14} />
          <span>Compose</span>
          <kbd className="df-kbd">C</kbd>
        </button>

        <div className="df-mail-rail__section">
          <span className="df-hub-dock-label">Mailboxes</span>
          {FOLDER_META.map((f) => (
            <button
              key={f.id}
              type="button"
              className={
                activeFolder === f.id
                  ? 'df-mail-nav-btn df-mail-nav-btn--active'
                  : 'df-mail-nav-btn'
              }
              onClick={() => {
                onChangeFolder(f.id);
                setComposeOpen(false);
              }}
            >
              <Icon name={f.icon} size={14} />
              <span className="df-mail-nav-btn__label">{f.label}</span>
              {f.id === 'unread' && gmailUnread + outlookUnread + totalImapUnread > 0 ? (
                <span className="df-ws-badge df-ws-tabular">
                  {gmailUnread + outlookUnread + totalImapUnread}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="df-mail-rail__section">
          <span className="df-hub-dock-label">Smart Triage</span>
          {BUCKET_META.map((b) => (
            <button
              key={b.id}
              type="button"
              className={
                bucketFilter === b.id
                  ? 'df-mail-nav-btn df-mail-nav-btn--active'
                  : 'df-mail-nav-btn'
              }
              onClick={() => setBucketFilter(b.id)}
            >
              <span className="df-mail-nav-btn__label">{b.label}</span>
              <span className="df-ws-badge df-ws-tabular">{bucketCounts[b.id]}</span>
            </button>
          ))}
        </div>

        <div className="df-mail-rail__section">
          <span className="df-hub-dock-label">Accounts</span>
          <button
            type="button"
            className={
              accountFilter === 'all'
                ? 'df-mail-nav-btn df-mail-nav-btn--active'
                : 'df-mail-nav-btn'
            }
            onClick={() => setAccountFilter('all')}
          >
            <span className="df-mail-nav-btn__label">Unified Inbox</span>
            <span className="df-ws-badge df-ws-tabular">{emails.length}</span>
          </button>
          <button
            type="button"
            className={
              accountFilter === 'gmail'
                ? 'df-mail-nav-btn df-mail-nav-btn--active'
                : 'df-mail-nav-btn'
            }
            onClick={() => (hasGmail ? setAccountFilter('gmail') : onOpenConnections('google'))}
          >
            <span
              className={
                hasGmail ? 'df-hub-status-dot df-hub-status-dot--live' : 'df-hub-status-dot'
              }
            />
            <span className="df-mail-nav-btn__label">
              {hasGmail ? (googleStatus.email ?? 'Gmail') : 'Connect Gmail'}
            </span>
            {hasGmail && gmailUnread > 0 ? (
              <span className="df-ws-badge df-ws-tabular">{gmailUnread}</span>
            ) : null}
            <ServiceLogo id="gmail" size={15} />
          </button>
          <button
            type="button"
            className={
              accountFilter === 'outlook'
                ? 'df-mail-nav-btn df-mail-nav-btn--active'
                : 'df-mail-nav-btn'
            }
            onClick={() =>
              hasOutlook ? setAccountFilter('outlook') : onOpenConnections('microsoft')
            }
          >
            <span
              className={
                hasOutlook ? 'df-hub-status-dot df-hub-status-dot--live' : 'df-hub-status-dot'
              }
            />
            <span className="df-mail-nav-btn__label">
              {hasOutlook ? (microsoftStatus.email ?? 'Outlook') : 'Connect Outlook'}
            </span>
            {hasOutlook && outlookUnread > 0 ? (
              <span className="df-ws-badge df-ws-tabular">{outlookUnread}</span>
            ) : null}
            <ServiceLogo id="outlook" size={15} />
          </button>
          {imapAccounts.map((acc) => {
            const filterKey = `imap:${acc.id}`;
            const accUnread = imapUnreadByAccount[acc.id] ?? 0;
            return (
              <button
                key={acc.id}
                type="button"
                className={
                  accountFilter === filterKey
                    ? 'df-mail-nav-btn df-mail-nav-btn--active'
                    : 'df-mail-nav-btn'
                }
                title={`${acc.label} (${acc.email})`}
                onClick={() => setAccountFilter(filterKey)}
              >
                <span className="df-hub-status-dot df-hub-status-dot--live" />
                <span className="df-mail-nav-btn__label">{acc.label}</span>
                {accUnread > 0 ? (
                  <span className="df-ws-badge df-ws-tabular">{accUnread}</span>
                ) : null}
                <ServiceLogo
                  id={resolveServiceLogoId({ id: acc.preset, name: acc.label })}
                  size={15}
                />
              </button>
            );
          })}
          <button
            type="button"
            className="df-mail-nav-btn"
            onClick={() => onOpenConnections('imap')}
          >
            <Icon name="plus" size={13} />
            <span className="df-mail-nav-btn__label">Apple / Hostinger / IMAP</span>
            <ServiceLogo id="icloud" size={15} />
          </button>
        </div>

        <button
          type="button"
          className="df-mail-kbd-trigger"
          onClick={() => setShortcutsOpen((v) => !v)}
        >
          <Icon name="keyboard" size={14} />
          <span>Shortcuts</span>
          <kbd className="df-kbd">?</kbd>
        </button>

        {shortcutsOpen ? (
          <div className="df-mail-kbd-card">
            <div>
              <kbd className="df-kbd">J</kbd> / <kbd className="df-kbd">K</kbd> Navigate
            </div>
            <div>
              <kbd className="df-kbd">C</kbd> Compose · <kbd className="df-kbd">R</kbd> Reply
            </div>
            <div>
              <kbd className="df-kbd">E</kbd> Archive · <kbd className="df-kbd">S</kbd> Star ·{' '}
              <kbd className="df-kbd">U</kbd> Unread
            </div>
            <div>
              <kbd className="df-kbd">/</kbd> Search · <kbd className="df-kbd">Esc</kbd> Close
            </div>
          </div>
        ) : null}
      </aside>

      {/* Pane 2: High-Density Zero Message List */}
      <section className="df-mail-list-pane" aria-label="Message list">
        <div className="df-mail-list-pane__head">
          <label className="df-mail-search">
            <Icon name="search" size={14} />
            <input
              ref={searchInputRef}
              type="search"
              placeholder="Search mail (press /)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search mailbox"
            />
          </label>
          {archivedCount > 0 ? (
            <button
              type="button"
              className="df-cat-chip"
              aria-pressed={showDismissed}
              onClick={() => setShowDismissed((v) => !v)}
            >
              {showDismissed ? 'Hide archived' : `${archivedCount} done`}
            </button>
          ) : null}
        </div>

        {!hasAnyMail ? (
          <div className="df-mail-empty">
            <Icon name="mail" size={24} />
            <h3>Connect Gmail, Outlook, or IMAP/SMTP</h3>
            <p className="df-hub-item__snippet">
              Bring Gmail, Microsoft 365, Apple iCloud Mail, Hostinger, and any custom IMAP/SMTP
              mailbox into one keyboard-first inbox with sandboxed Rich HTML rendering, direct send,
              and zero server-side mail storage.
            </p>
            <div className="df-hub-item__actions">
              <button
                type="button"
                className="df-bento-cta"
                onClick={() => onOpenConnections('google')}
              >
                <span>Connect Google</span>
                <ServiceLogo id="google" size={15} />
              </button>
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => onOpenConnections('microsoft')}
              >
                <span>Connect Microsoft 365</span>
                <ServiceLogo id="microsoft" size={15} />
              </button>
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => onOpenConnections('imap')}
              >
                <span>Apple Mail / Hostinger / IMAP</span>
                <span className="df-service-logo-pair" aria-hidden="true">
                  <ServiceLogo id="icloud" size={14} />
                  <ServiceLogo id="hostinger" size={14} />
                </span>
              </button>
            </div>
          </div>
        ) : visibleEmails.length === 0 ? (
          <div className="df-mail-empty">
            <Icon name="circle-check" size={24} />
            <h3>{loading ? 'Syncing mailbox…' : 'Inbox Zero'}</h3>
            <p className="df-hub-item__snippet">
              {loading
                ? 'Fetching live messages from your connected accounts.'
                : 'No messages match this folder or filter. Enjoy the calm.'}
            </p>
          </div>
        ) : (
          <div className="df-mail-rows" role="listbox" aria-label="Email threads">
            {visibleEmails.map(({ msg, sender, bucket, key }) => {
              const isSelected = !composeOpen && selectedEntry?.key === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={[
                    'df-mail-row',
                    isSelected ? 'df-mail-row--active' : '',
                    msg.unread ? 'df-mail-row--unread' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => {
                    setSelectedId(key);
                    setComposeOpen(false);
                  }}
                >
                  <span
                    className={`df-mail-avatar df-mail-avatar--slot-${sender.colorSlot}`}
                    aria-hidden="true"
                  >
                    {masked ? '••' : sender.initials}
                  </span>
                  <div className="df-mail-row__content">
                    <div className="df-mail-row__top">
                      <span className="df-mail-row__sender">
                        {msg.unread ? (
                          <i className="df-mail-unread-dot" aria-hidden="true" />
                        ) : null}
                        {masked ? '••••' : sender.name}
                      </span>
                      <span className="df-mail-row__time">{formatRelativeEmailTime(msg.date)}</span>
                    </div>
                    <div className="df-mail-row__subject">{masked ? '••••' : msg.subject}</div>
                    <div className="df-mail-row__snippet">
                      {masked ? 'Masked by Privacy Curtain' : msg.snippet}
                    </div>
                    <div className="df-mail-row__badges">
                      <span className="df-mini-tag">
                        {msg.source === 'outlook'
                          ? 'Outlook'
                          : msg.source === 'imap'
                            ? (msg.accountLabel ?? 'IMAP')
                            : 'Gmail'}
                      </span>
                      <span className="df-mini-tag">{bucket}</span>
                      {msg.starred ? <Icon name="star" size={11} /> : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Pane 3: Sandboxed Rich HTML Reader OR React-Email Compose Studio */}
      <section
        className="df-mail-stage"
        aria-label={composeOpen ? 'Email Compose Studio' : 'Email Reader'}
      >
        {composeOpen ? (
          <div className="df-compose">
            <header className="df-compose__head">
              <div className="df-bento-title-group">
                <h3 className="df-bento-title">React Email Compose Studio</h3>
                <span className="df-ws-badge">Live rich HTML</span>
              </div>
              <div className="df-bento-head-actions">
                <button type="button" className="df-bento-pill-btn" onClick={handleInsertFreeSlots}>
                  <Icon name="calendar-days" size={13} />
                  <span>Insert free times</span>
                </button>
                <button
                  type="button"
                  className="df-ws-icon-btn"
                  aria-label="Close compose studio"
                  onClick={() => setComposeOpen(false)}
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            </header>

            <fieldset className="df-compose__templates" aria-label="Email templates">
              {EMAIL_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={draft.template === tpl.id}
                  onClick={() => applyTemplate(tpl.id)}
                  title={tpl.tagline}
                >
                  {tpl.label}
                </button>
              ))}
            </fieldset>

            <div className="df-compose__split">
              <section
                aria-label="Compose email editor"
                className={
                  dragOverCompose
                    ? 'df-compose__editor df-compose__editor--drag'
                    : 'df-compose__editor'
                }
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCompose(true);
                }}
                onDragLeave={() => setDragOverCompose(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverCompose(false);
                  if (e.dataTransfer.files.length > 0) {
                    void addAttachmentFiles(e.dataTransfer.files);
                  }
                }}
              >
                <input
                  ref={composeFileInputRef}
                  type="file"
                  multiple
                  className="df-visually-hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      void addAttachmentFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <div className="df-compose__row-inline">
                  <fieldset className="df-hub-tabs" aria-label="Send via account">
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={composeSendTarget === 'gmail'}
                      onClick={() => {
                        setComposeSendTarget('gmail');
                        setDraft((p) => ({ ...p, provider: 'gmail' }));
                      }}
                    >
                      Gmail
                    </button>
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={composeSendTarget === 'outlook'}
                      onClick={() => {
                        setComposeSendTarget('outlook');
                        setDraft((p) => ({ ...p, provider: 'outlook' }));
                      }}
                    >
                      Outlook
                    </button>
                    {imapAccounts.map((acc) => (
                      <button
                        key={acc.id}
                        type="button"
                        className="df-cat-chip"
                        aria-pressed={composeSendTarget === `imap:${acc.id}`}
                        onClick={() => setComposeSendTarget(`imap:${acc.id}`)}
                      >
                        {acc.label}
                      </button>
                    ))}
                  </fieldset>
                  <div className="df-hub-item__actions">
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() => composeFileInputRef.current?.click()}
                    >
                      <Icon name="paperclip" size={13} />
                      <span>Attach{attachments.length > 0 ? ` (${attachments.length})` : ''}</span>
                    </button>
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      onClick={() =>
                        onOpenGlancePrompt(
                          `Polish this email to "${draft.to || 'recipient'}" with subject "${draft.subject || 'Update'}":\n\n${draft.body}`,
                        )
                      }
                    >
                      <Icon name="sparkles" size={13} />
                      <span>Polish with Glance</span>
                    </button>
                  </div>
                </div>

                <label className="df-cal-field">
                  <span>To</span>
                  <input
                    type="text"
                    className="df-ws-search-input"
                    placeholder="name@company.com"
                    value={draft.to}
                    onChange={(e) => setDraft((p) => ({ ...p, to: e.target.value }))}
                  />
                </label>
                <label className="df-cal-field">
                  <span>Subject</span>
                  <input
                    type="text"
                    className="df-ws-search-input"
                    placeholder="Crisp, actionable subject"
                    value={draft.subject}
                    onChange={(e) => setDraft((p) => ({ ...p, subject: e.target.value }))}
                  />
                </label>
                <label className="df-cal-field">
                  <span>Card Heading (optional)</span>
                  <input
                    type="text"
                    className="df-ws-search-input"
                    placeholder="Leave blank for minimal plain reply"
                    value={draft.heading}
                    onChange={(e) => setDraft((p) => ({ ...p, heading: e.target.value }))}
                  />
                </label>
                <label className="df-cal-field">
                  <span>Message Body</span>
                  <textarea
                    rows={7}
                    className="df-cal-textarea"
                    value={draft.body}
                    onChange={(e) => setDraft((p) => ({ ...p, body: e.target.value }))}
                  />
                </label>
                <div className="df-compose__cta-inputs">
                  <label className="df-cal-field">
                    <span>Button Label (optional)</span>
                    <input
                      type="text"
                      className="df-ws-search-input"
                      placeholder="e.g. Review doc"
                      value={draft.ctaLabel}
                      onChange={(e) => setDraft((p) => ({ ...p, ctaLabel: e.target.value }))}
                    />
                  </label>
                  <label className="df-cal-field">
                    <span>Button URL</span>
                    <input
                      type="url"
                      className="df-ws-search-input"
                      placeholder="https://…"
                      value={draft.ctaUrl}
                      onChange={(e) => setDraft((p) => ({ ...p, ctaUrl: e.target.value }))}
                    />
                  </label>
                </div>
                <label className="df-cal-field">
                  <span>Signature</span>
                  <textarea
                    rows={2}
                    className="df-cal-textarea"
                    value={draft.signature}
                    onChange={(e) => setDraft((p) => ({ ...p, signature: e.target.value }))}
                  />
                </label>

                <div
                  className="df-compose__attachments"
                  data-unsaved={attachments.length > 0 ? '' : undefined}
                >
                  <div className="df-compose__attachments-head">
                    <span className="df-hub-item__meta">
                      {attachments.length > 0
                        ? `${attachments.length} ${attachments.length === 1 ? 'file' : 'files'} · ${formatAttachmentSize(totalAttachedBytes)} / 10 MB`
                        : 'Drag & drop files here or click Attach (up to 10 MB)'}
                    </span>
                    <button
                      type="button"
                      className="df-cal-link-quiet"
                      onClick={() => composeFileInputRef.current?.click()}
                    >
                      + Add file
                    </button>
                  </div>
                  {attachments.length > 0 ? (
                    <div className="df-email-attachments">
                      {attachments.map((att) => (
                        <span key={att.id} className="df-email-att-chip df-email-att-chip--draft">
                          <Icon name="paperclip" size={12} />
                          <span>{att.filename}</span>
                          <small>{formatAttachmentSize(att.size)}</small>
                          <button
                            type="button"
                            className="df-email-att-chip__remove"
                            aria-label={`Remove ${att.filename}`}
                            onClick={() =>
                              setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                            }
                          >
                            <Icon name="x" size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </section>

              {/* React Email Live Sandboxed Preview */}
              <div className="df-compose__preview">
                <div className="df-compose__preview-bar">
                  <fieldset className="df-mini-seg" aria-label="Email preview mode">
                    <button
                      type="button"
                      className={
                        composePreviewTab === 'desktop'
                          ? 'df-mini-seg__btn active'
                          : 'df-mini-seg__btn'
                      }
                      onClick={() => setComposePreviewTab('desktop')}
                    >
                      <Icon name="monitor" size={12} /> Desktop
                    </button>
                    <button
                      type="button"
                      className={
                        composePreviewTab === 'mobile'
                          ? 'df-mini-seg__btn active'
                          : 'df-mini-seg__btn'
                      }
                      onClick={() => setComposePreviewTab('mobile')}
                    >
                      <Icon name="smartphone" size={12} /> Mobile
                    </button>
                    <button
                      type="button"
                      className={
                        composePreviewTab === 'text'
                          ? 'df-mini-seg__btn active'
                          : 'df-mini-seg__btn'
                      }
                      onClick={() => setComposePreviewTab('text')}
                    >
                      <Icon name="file-text" size={12} /> Text
                    </button>
                    <button
                      type="button"
                      className={
                        composePreviewTab === 'html'
                          ? 'df-mini-seg__btn active'
                          : 'df-mini-seg__btn'
                      }
                      onClick={() => setComposePreviewTab('html')}
                    >
                      <Icon name="code" size={12} /> HTML
                    </button>
                  </fieldset>
                </div>

                <div className="df-compose__preview-canvas">
                  {composePreviewTab === 'text' ? (
                    <pre className="df-email-code">{renderedComposePlain}</pre>
                  ) : composePreviewTab === 'html' ? (
                    <pre className="df-email-code">{renderedComposeHtml}</pre>
                  ) : (
                    <EmailHtmlFrame
                      html={renderedComposeHtml}
                      title="React Email live preview"
                      viewport={composePreviewTab}
                      surface="paper"
                      allowRemoteImages={true}
                    />
                  )}
                </div>
              </div>
            </div>

            <footer className="df-compose__foot">
              <div className="df-hub-item__actions">
                {canDirectSend ? (
                  <button
                    type="button"
                    className="df-bento-cta"
                    disabled={sending}
                    onClick={() => void handleDirectSend()}
                  >
                    <Icon name="send" size={13} />
                    <span>
                      {sending
                        ? 'Sending…'
                        : `Send via ${
                            selectedImapSender
                              ? selectedImapSender.label
                              : composeSendTarget === 'outlook'
                                ? 'Outlook'
                                : 'Gmail'
                          }`}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="df-bento-cta"
                    disabled={upgradingProvider !== null}
                    onClick={() =>
                      void triggerUpgradeOAuth(
                        composeSendTarget === 'outlook' ? 'microsoft' : 'google',
                      )
                    }
                  >
                    <Icon name="send" size={13} />
                    <span>
                      Enable direct {composeSendTarget === 'outlook' ? 'Outlook' : 'Gmail'} send
                    </span>
                  </button>
                )}
                {!selectedImapSender ? (
                  <a
                    className="df-bento-pill-btn"
                    href={buildProviderComposeUrl(
                      composeSendTarget === 'outlook' ? 'outlook' : 'gmail',
                      draft,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Open in {composeSendTarget === 'outlook' ? 'Outlook' : 'Gmail'}</span>
                    <Icon name="arrow-up-right" size={13} />
                  </a>
                ) : null}
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => void handleCopyRichEmail()}
                >
                  <Icon name="copy" size={13} />
                  <span>Copy Rich HTML</span>
                </button>
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => void handleCopyPlainEmail()}
                >
                  <span>Copy Text</span>
                </button>
              </div>
              <span className="df-hub-item__meta">Zero server retention</span>
            </footer>
          </div>
        ) : selectedEntry && selectedMsg && selectedKey ? (
          <div className="df-reader">
            <header className="df-reader__head">
              <div className="df-reader__title-row">
                <h2 className="df-reader__subject">{masked ? '••••' : selectedMsg.subject}</h2>
                <div className="df-hub-item__actions">
                  <button
                    type="button"
                    className="df-bento-cta"
                    onClick={() => openReplyFor(selectedMsg)}
                  >
                    <Icon name="reply" size={13} />
                    <span>Reply</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    disabled={actionBusy}
                    title={selectedMsg.starred ? 'Remove star (S)' : 'Star / Flag (S)'}
                    onClick={() =>
                      void runMailAction(
                        selectedMsg,
                        selectedKey,
                        selectedMsg.starred ? 'unstar' : 'star',
                      )
                    }
                  >
                    <Icon name="star" size={13} />
                    <span>{selectedMsg.starred ? 'Starred' : 'Star'}</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    disabled={actionBusy}
                    title="Toggle read/unread (U)"
                    onClick={() =>
                      void runMailAction(
                        selectedMsg,
                        selectedKey,
                        selectedMsg.unread ? 'markRead' : 'markUnread',
                      )
                    }
                  >
                    <Icon name="mail" size={13} />
                    <span>{selectedMsg.unread ? 'Mark read' : 'Mark unread'}</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    disabled={actionBusy}
                    title="Archive (E)"
                    onClick={() => void runMailAction(selectedMsg, selectedKey, 'archive')}
                  >
                    <Icon name="archive" size={13} />
                    <span>Archive</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn df-cal-btn-danger"
                    disabled={actionBusy}
                    title="Move to trash"
                    onClick={() => void runMailAction(selectedMsg, selectedKey, 'trash')}
                  >
                    <Icon name="trash-2" size={13} />
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() =>
                      onOpenGlancePrompt(
                        `Summarize and draft a crisp reply to "${selectedMsg.subject}" from ${selectedMsg.from}. Context: ${plainTextBody.slice(0, 600) || selectedMsg.snippet}`,
                      )
                    }
                  >
                    <Icon name="sparkles" size={13} />
                    <span>Glance</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() => onTakeNotes(selectedMsg)}
                  >
                    <Icon name="file-text" size={13} />
                    <span>Take notes</span>
                  </button>
                  <button
                    type="button"
                    className="df-bento-pill-btn"
                    onClick={() => onSaveBookmark(selectedMsg)}
                  >
                    <Icon name="bookmark" size={13} />
                  </button>
                  {selectedMsg.url ? (
                    <a
                      className="df-bento-pill-btn"
                      href={selectedMsg.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>{selectedMsg.source === 'outlook' ? 'Outlook' : 'Gmail'}</span>
                      <Icon name="arrow-up-right" size={13} />
                    </a>
                  ) : null}
                </div>
              </div>

              <div className="df-reader__meta-bar">
                <div className="df-reader__sender-box">
                  <span
                    className={`df-mail-avatar df-mail-avatar--lg df-mail-avatar--slot-${selectedEntry.sender.colorSlot}`}
                    aria-hidden="true"
                  >
                    {masked ? '••' : selectedEntry.sender.initials}
                  </span>
                  <div>
                    <strong className="df-reader__sender-name">
                      {masked ? '••••' : selectedEntry.sender.name}
                    </strong>
                    <div className="df-hub-item__meta">
                      {masked ? '••••' : selectedEntry.sender.email || selectedMsg.from}
                      {selectedMsg.to ? ` · To: ${masked ? '••••' : selectedMsg.to}` : ''}
                    </div>
                  </div>
                </div>

                <div className="df-reader__controls">
                  <span className="df-ws-badge">{formatRelativeEmailTime(selectedMsg.date)}</span>
                  <fieldset className="df-mini-seg" aria-label="Email display format">
                    <button
                      type="button"
                      className={
                        renderMode === 'rich' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'
                      }
                      onClick={() => setRenderMode('rich')}
                    >
                      Rich HTML
                    </button>
                    <button
                      type="button"
                      className={
                        renderMode === 'reader' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'
                      }
                      onClick={() => setRenderMode('reader')}
                    >
                      Reader
                    </button>
                    <button
                      type="button"
                      className={
                        renderMode === 'text' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'
                      }
                      onClick={() => setRenderMode('text')}
                    >
                      Plain
                    </button>
                  </fieldset>
                  <fieldset className="df-mini-seg" aria-label="Viewport width">
                    <button
                      type="button"
                      className={
                        readerViewport === 'desktop'
                          ? 'df-mini-seg__btn active'
                          : 'df-mini-seg__btn'
                      }
                      onClick={() => setReaderViewport('desktop')}
                      title="Desktop width"
                    >
                      <Icon name="monitor" size={12} />
                    </button>
                    <button
                      type="button"
                      className={
                        readerViewport === 'mobile' ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'
                      }
                      onClick={() => setReaderViewport('mobile')}
                      title="Mobile 390px responsive view"
                    >
                      <Icon name="smartphone" size={12} />
                    </button>
                  </fieldset>
                  <button
                    type="button"
                    className="df-cat-chip"
                    aria-pressed={allowRemoteImages}
                    title="Toggle remote images (1x1 trackers are always stripped)"
                    onClick={() => setAllowRemoteImages((v) => !v)}
                  >
                    <Icon name={allowRemoteImages ? 'eye' : 'eye-off'} size={12} />
                    <span>Images</span>
                  </button>
                  <button
                    type="button"
                    className="df-cat-chip"
                    aria-pressed={readerSurface === 'paper'}
                    onClick={() => setReaderSurface((s) => (s === 'paper' ? 'glass' : 'paper'))}
                  >
                    {readerSurface === 'paper' ? 'Paper' : 'Glass'}
                  </button>
                </div>
              </div>
            </header>

            {/* Sandboxed Rich HTML / Reader / Plain Text Surface */}
            <div className="df-reader__body">
              {detectedMeetingLink ? (
                <div className="df-reader__banner">
                  <Icon name="video" size={15} />
                  <span>Video meeting link detected in this thread</span>
                  <a
                    className="df-bento-cta"
                    href={detectedMeetingLink}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Join meeting</span>
                    <Icon name="arrow-up-right" size={13} />
                  </a>
                </div>
              ) : null}

              {selectedBody?.attachments && selectedBody.attachments.length > 0 ? (
                <section className="df-email-attachments" aria-label="Attachments">
                  {selectedBody.attachments.map((att) => (
                    <button
                      key={att.id}
                      type="button"
                      className="df-email-att-chip"
                      disabled={downloadingAttId === att.id}
                      onClick={() => void handleDownloadAttachment(att)}
                    >
                      <Icon name="download" size={12} />
                      <span>
                        {masked
                          ? '••••'
                          : downloadingAttId === att.id
                            ? `Downloading ${att.name}…`
                            : att.name}
                      </span>
                      {att.size > 0 ? <small>{formatAttachmentSize(att.size)}</small> : null}
                    </button>
                  ))}
                </section>
              ) : null}

              {masked ? (
                <div className="df-email-frame df-email-frame--desktop df-email-frame--glass">
                  <div className="df-email-card">
                    <p className="df-email-card__p">
                      Message contents hidden while Privacy Curtain is active.
                    </p>
                  </div>
                </div>
              ) : needsGmailUpgrade ? (
                <div className="df-email-frame df-email-frame--desktop df-email-frame--paper">
                  <div className="df-email-card">
                    <div className="df-email-privacy-pill">
                      <Icon name="shield-check" size={14} />
                      <span>
                        Your Gmail connection currently uses metadata-only scope — upgrade once for
                        full Rich HTML rendering, Mark Read, Archive, Star, and Direct Send.
                      </span>
                    </div>
                    <h3 className="df-email-card__heading">{selectedMsg.subject}</h3>
                    <p className="df-email-card__p">
                      {selectedMsg.snippet || 'No preview snippet returned by Gmail.'}
                    </p>
                    <div className="df-hub-item__actions">
                      <button
                        type="button"
                        className="df-bento-cta"
                        disabled={upgradingProvider === 'google'}
                        onClick={() => void triggerUpgradeOAuth('google')}
                      >
                        <Icon name="sparkles" size={13} />
                        <span>
                          {upgradingProvider === 'google'
                            ? 'Redirecting to Google…'
                            : 'Enable Rich HTML Gmail & Direct Send'}
                        </span>
                      </button>
                      <a
                        className="df-bento-pill-btn"
                        href={selectedMsg.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>Open in Gmail</span>
                        <Icon name="arrow-up-right" size={13} />
                      </a>
                    </div>
                  </div>
                </div>
              ) : bodyLoadingKey === selectedKey ? (
                <div className="df-email-frame df-email-frame--desktop df-email-frame--paper">
                  <div className="df-email-card">
                    <p className="df-email-card__p">Streaming full rich HTML message securely…</p>
                    <p className="df-hub-item__snippet">{selectedMsg.snippet}</p>
                  </div>
                </div>
              ) : selectedBody ? (
                renderMode === 'text' ? (
                  <div
                    className={`df-email-frame df-email-frame--${readerViewport} df-email-frame--${readerSurface}`}
                  >
                    <pre className="df-email-plain">{plainTextBody || selectedMsg.snippet}</pre>
                  </div>
                ) : renderMode === 'rich' && selectedBody.contentType === 'html' ? (
                  <EmailHtmlFrame
                    html={selectedBody.content}
                    title={`Email: ${selectedMsg.subject}`}
                    viewport={readerViewport}
                    surface={readerSurface}
                    allowRemoteImages={allowRemoteImages}
                    onEnableRemoteImages={() => setAllowRemoteImages(true)}
                  />
                ) : selectedBody.contentType === 'html' && readerSanitizedHtml ? (
                  <div
                    className={`df-email-frame df-email-frame--${readerViewport} df-email-frame--${readerSurface}`}
                  >
                    <div
                      className="df-email-card df-email-sanitized"
                      // biome-ignore lint/security/noDangerouslySetInnerHtml: strict DOMParser allowlist in sanitizeEmailHtml
                      dangerouslySetInnerHTML={{ __html: readerSanitizedHtml }}
                    />
                  </div>
                ) : (
                  <div
                    className={`df-email-frame df-email-frame--${readerViewport} df-email-frame--${readerSurface}`}
                  >
                    <pre className="df-email-plain">
                      {selectedBody.content || selectedMsg.snippet}
                    </pre>
                  </div>
                )
              ) : (
                <div className="df-email-frame df-email-frame--desktop df-email-frame--paper">
                  <div className="df-email-card">
                    <p className="df-email-card__p">{selectedMsg.snippet}</p>
                    {bodyError ? <p className="df-hub-item__meta">{bodyError}</p> : null}
                  </div>
                </div>
              )}
            </div>

            {/* Inline Quick Reply Bar */}
            <form
              className="df-reader__quick-reply"
              onSubmit={(e) => {
                e.preventDefault();
                openReplyFor(selectedMsg, quickReplyText);
              }}
            >
              <input
                ref={quickReplyFileInputRef}
                type="file"
                multiple
                className="df-visually-hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    openReplyFor(selectedMsg, quickReplyText, e.target.files);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="df-ws-icon-btn"
                title="Attach file(s) to reply"
                aria-label="Attach files to reply"
                onClick={() => quickReplyFileInputRef.current?.click()}
              >
                <Icon name="paperclip" size={14} />
              </button>
              <input
                type="text"
                className="df-ws-search-input"
                placeholder={`Quick reply to ${masked ? 'sender' : selectedEntry.sender.name}…`}
                value={quickReplyText}
                onChange={(e) => setQuickReplyText(e.target.value)}
              />
              <button type="submit" className="df-bento-cta">
                <Icon name="send" size={13} />
                <span>Compose reply</span>
              </button>
            </form>
          </div>
        ) : (
          <div className="df-mail-empty">
            <Icon name="mail" size={26} />
            <h3>Select a thread or start composing</h3>
            <p className="df-hub-item__snippet">
              Press <kbd className="df-kbd">C</kbd> to open the React Email Compose Studio with live
              Desktop, Mobile, Plain Text, and HTML previews.
            </p>
          </div>
        )}
      </section>
    </section>
  );
}
