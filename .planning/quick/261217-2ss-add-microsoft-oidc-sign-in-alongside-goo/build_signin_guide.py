"""Builds the DayFlow sign-in provider setup guide (Google, Microsoft, Apple) as a PDF."""
from __future__ import annotations

import sys
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    CondPageBreak, Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer,
    Table, TableStyle,
)

OUT = sys.argv[1]
LOGO = "/home/smudoshi/Github/UDC/DayFlow/apps/web/public/dayflow-logo.png"
FONT_DIR = "/usr/share/fonts/truetype/dejavu/"

pdfmetrics.registerFont(TTFont("Sans", FONT_DIR + "DejaVuSans.ttf"))
pdfmetrics.registerFont(TTFont("Sans-Bold", FONT_DIR + "DejaVuSans-Bold.ttf"))
pdfmetrics.registerFont(TTFont("Sans-Oblique", FONT_DIR + "DejaVuSans-Oblique.ttf"))
pdfmetrics.registerFont(TTFont("Mono", FONT_DIR + "DejaVuSansMono.ttf"))
pdfmetrics.registerFontFamily("Sans", normal="Sans", bold="Sans-Bold", italic="Sans-Oblique")

ORANGE = colors.HexColor("#ff5c16")
ORANGE_STRONG = colors.HexColor("#b83f0a")
ORANGE_SOFT = colors.HexColor("#ffe8dc")
INK = colors.HexColor("#1d1b19")
MUTED = colors.HexColor("#5f5a55")
LINE = colors.HexColor("#e4ded8")
BLUE_SOFT = colors.HexColor("#e7f0fb")
BLUE = colors.HexColor("#1f5fae")
RED_SOFT = colors.HexColor("#fdeaea")
RED = colors.HexColor("#a32020")
GREEN_SOFT = colors.HexColor("#e6f4ea")
GREEN = colors.HexColor("#1e6b34")
CODE_BG = colors.HexColor("#f4f1ee")

BASE = ParagraphStyle("base", fontName="Sans", fontSize=10.5, leading=15, textColor=INK)
S = {
    "title": ParagraphStyle("title", parent=BASE, fontName="Sans-Bold", fontSize=28, leading=34,
                            alignment=TA_CENTER),
    "subtitle": ParagraphStyle("subtitle", parent=BASE, fontSize=13, leading=18,
                               textColor=MUTED, alignment=TA_CENTER),
    "h1": ParagraphStyle("h1", parent=BASE, fontName="Sans-Bold", fontSize=20, leading=25,
                         textColor=ORANGE_STRONG, spaceBefore=4, spaceAfter=8, keepWithNext=1),
    "h2": ParagraphStyle("h2", parent=BASE, fontName="Sans-Bold", fontSize=13.5, leading=18,
                         spaceBefore=12, spaceAfter=5, keepWithNext=1),
    "body": ParagraphStyle("body", parent=BASE, spaceAfter=6),
    "small": ParagraphStyle("small", parent=BASE, fontSize=9, leading=12.5, textColor=MUTED),
    "step": ParagraphStyle("step", parent=BASE, spaceAfter=0),
    "num": ParagraphStyle("num", parent=BASE, fontName="Sans-Bold", fontSize=11,
                          textColor=colors.white, alignment=TA_CENTER, leading=14),
    "box": ParagraphStyle("box", parent=BASE, fontSize=10, leading=14),
    "cell": ParagraphStyle("cell", parent=BASE, fontSize=9.5, leading=13),
    "cellb": ParagraphStyle("cellb", parent=BASE, fontName="Sans-Bold", fontSize=9.5, leading=13),
    "code": ParagraphStyle("code", parent=BASE, fontName="Mono", fontSize=9.5, leading=13.5),
}

PUBLIC_URL = "https://www.dayflow.my"


def code(text: str) -> str:
    return f'<font name="Mono" size="9.5" color="#7a2a06">{text}</font>'


def P(text: str, style: str = "body") -> Paragraph:
    return Paragraph(text, S[style])


def callout(kind: str, title: str, text: str) -> Table:
    palette = {
        "tip": (BLUE_SOFT, BLUE),
        "warn": (RED_SOFT, RED),
        "copy": (ORANGE_SOFT, ORANGE_STRONG),
        "done": (GREEN_SOFT, GREEN),
    }
    bg, fg = palette[kind]
    body = Paragraph(f'<font name="Sans-Bold" color="{fg.hexval()}">{title}</font><br/>{text}',
                     S["box"])
    t = Table([[body]], colWidths=[6.5 * inch])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), bg),
        ("LINEBEFORE", (0, 0), (0, -1), 4, fg),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
    ]))
    return KeepTogether([Spacer(1, 4), t, Spacer(1, 6)])


def code_block(lines: list[str]) -> Table:
    body = Paragraph("<br/>".join(lines), S["code"])
    t = Table([[body]], colWidths=[6.5 * inch])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), CODE_BG),
        ("BOX", (0, 0), (-1, -1), 0.5, LINE),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    return KeepTogether([Spacer(1, 3), t, Spacer(1, 6)])


class Steps:
    """Numbered steps whose counter continues across sections of one chapter."""

    def __init__(self) -> None:
        self.n = 0

    def __call__(self, text: str, *extra: object) -> KeepTogether:
        self.n += 1
        badge = Table([[Paragraph(str(self.n), S["num"])]], colWidths=[0.32 * inch],
                      rowHeights=[0.32 * inch])
        badge.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), ORANGE),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("ROUNDEDCORNERS", [8, 8, 8, 8]),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
        content: list[object] = [Paragraph(text, S["step"])]
        for e in extra:
            content.append(Spacer(1, 3))
            if isinstance(e, str):
                content.append(Paragraph(e, S["step"]))
            elif isinstance(e, KeepTogether):
                # KeepTogether can't size inside a table cell; inline its parts at cell width.
                for part in e._content:
                    if isinstance(part, Table) and len(part._argW) == 1:
                        part._argW = [6.0 * inch]
                    content.append(part)
            else:
                content.append(e)
        row = Table([[badge, content]], colWidths=[0.45 * inch, 6.05 * inch])
        row.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ]))
        return KeepTogether([row])


def bullets(items: list[str]) -> Paragraph:
    return Paragraph("<br/>".join(f"•&nbsp;&nbsp;{i}" for i in items),
                     ParagraphStyle("bl", parent=S["step"], leftIndent=10, firstLineIndent=-10))


def grid(rows: list[list[str]], widths: list[float], header: bool = True) -> Table:
    data = [[Paragraph(c, S["cellb"] if (header and r == 0) else S["cell"]) for c in row]
            for r, row in enumerate(rows)]
    t = Table(data, colWidths=[w * inch for w in widths], repeatRows=1 if header else 0)
    style = [
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]
    if header:
        style.append(("BACKGROUND", (0, 0), (-1, 0), ORANGE_SOFT))
    t.setStyle(TableStyle(style))
    return t


def on_page(canvas, doc) -> None:
    if doc.page == 1:
        return
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    canvas.line(inch, 0.7 * inch, 7.5 * inch, 0.7 * inch)
    canvas.setFont("Sans", 8.5)
    canvas.setFillColor(MUTED)
    canvas.drawString(inch, 0.5 * inch, "DayFlow · Setting up Sign in with Google, Microsoft and Apple")
    canvas.drawRightString(7.5 * inch, 0.5 * inch, f"Page {doc.page}")
    canvas.restoreState()


story: list[object] = []

# ── Cover ─────────────────────────────────────────────────────────────────────
story += [
    Spacer(1, 1.3 * inch),
    Image(LOGO, width=1.3 * inch, height=1.3 * inch),
    Spacer(1, 0.35 * inch),
    P("Setting up “Sign in with” buttons for DayFlow", "title"),
    Spacer(1, 0.15 * inch),
    P("A step-by-step guide for Google, Microsoft and Apple", "subtitle"),
    Spacer(1, 0.6 * inch),
]
cover_box = Table([[P(
    "<b>What this guide is for.</b> DayFlow already contains the code for "
    "“Sign in with Google”, “Sign in with Microsoft” and “Sign in with Apple”. "
    "These buttons stay hidden until each company gives DayFlow permission to use its sign-in. "
    "You get that permission by registering DayFlow on each company’s developer website. "
    "This guide walks you through each registration one screen at a time. "
    "No programming is required.", "box")]], colWidths=[5.6 * inch])
cover_box.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, -1), ORANGE_SOFT),
    ("LEFTPADDING", (0, 0), (-1, -1), 16), ("RIGHTPADDING", (0, 0), (-1, -1), 16),
    ("TOPPADDING", (0, 0), (-1, -1), 12), ("BOTTOMPADDING", (0, 0), (-1, -1), 14),
]))
story += [cover_box, Spacer(1, 1.1 * inch),
          P("Prepared December 17, 2026 for www.dayflow.my", "subtitle"),
          PageBreak()]

# ── Overview ──────────────────────────────────────────────────────────────────
story += [
    P("Before you start", "h1"),
    P("How this works, in plain words", "h2"),
    P("Every “Sign in with …” button needs an introduction between two websites. When someone "
      "clicks “Sign in with Google”, DayFlow sends them to Google. Google asks who they are, then "
      "sends them back to DayFlow with a note confirming their identity. Google only does this "
      "for websites it has been told about in advance."),
    P("Registering DayFlow with each company produces two values, and DayFlow needs both:"),
    bullets([
        "<b>An ID</b>, which is a public name tag for DayFlow, for example "
        + code("1234-abc.apps.googleusercontent.com") + ".",
        "<b>A secret</b>, which works like a password for DayFlow itself. It is not your personal "
        "password and not anyone else’s. Treat it like a password: don’t email it or post it.",
    ]),
    Spacer(1, 6),
    P("You also give each company one <b>return address</b>. It tells the company where to send "
      "people back to after they sign in. The return addresses for DayFlow are below. They must be "
      "typed <b>exactly</b>, character for character."),
    grid([
        ["Company", "Return address (copy exactly)"],
        ["Google", code(f"{PUBLIC_URL}/v1/auth/oauth/google/callback")],
        ["Microsoft", code(f"{PUBLIC_URL}/v1/auth/oauth/microsoft/callback")],
        ["Apple", code(f"{PUBLIC_URL}/v1/auth/oauth/apple/callback")],
    ], [1.2, 5.3]),
    Spacer(1, 4),
    callout("tip", "Tip: copy and paste instead of typing",
            "The most common setup mistake is a small typo in a return address, such as a missing "
            "“s” in https or an extra slash at the end. Copy the address from this PDF and paste it."),
    P("The three companies at a glance", "h2"),
    grid([
        ["", "Google", "Microsoft", "Apple"],
        ["Cost", "Free", "Free", "$99 per year (Apple Developer Program)"],
        ["Time", "About 15 minutes", "About 15 minutes",
         "30–45 minutes, plus waiting time if you still need to join the Developer Program"],
        ["Difficulty", "Easiest", "Easy", "Most steps"],
        ["You will hand over", "ID + secret", "ID + secret",
         "4 items: Services ID, Team ID, Key ID and a small key file"],
    ], [1.15, 1.45, 1.45, 2.45]),
    Spacer(1, 6),
    P("<b>Recommended order:</b> do Google first, then Microsoft, and do Apple last or skip it for "
      "now. Each button works on its own, so one finished company can go live without the others."),
    P("Which account to use", "h2"),
    P("Use an account that belongs to the organization (Udoshi Deiter Collective) instead of a personal account "
      "where possible. Whoever owns the registration can change or delete it later, so it should "
      "belong to an account that the organization will keep."),
    callout("warn", "Keep secrets private",
            "When a page shows you a <b>secret</b> or lets you download a <b>key file</b>, it is "
            "often shown only once. Paste it straight into your notes file (see the last chapter) "
            "before you click away. Never send secrets by email, text message or chat."),
    P("A safe place to collect the values", "h2"),
    P("As you go, you’ll collect several values. Keep them in one private note on this computer, "
      "for example a file named " + code("dayflow-signin-values.txt") + " in your Documents folder. "
      "The last chapter explains how to hand them to DayFlow. After that, delete the note."),
    PageBreak(),
]

# ── Google ────────────────────────────────────────────────────────────────────
g = Steps()
story += [
    P("Part 1 — Google", "h1"),
    P("You will create a “project” in Google’s developer console, describe DayFlow, and create a "
      "“client”. The client is the ID-and-secret pair. Google redesigns these pages from time to "
      "time. If a button name differs slightly, look for the closest match."),
    P("A. Create a project", "h2"),
    g("Open " + code("https://console.cloud.google.com") + " in your web browser and sign in with "
      "the Google account that should own DayFlow’s registration.",
      "If this is the first visit, Google asks you to pick your country and accept the Terms of "
      "Service. Do so and continue."),
    g("At the top left, next to the words “Google Cloud”, click the <b>project picker</b> (it may "
      "say “Select a project”). In the window that opens, click <b>New project</b> (top right)."),
    g("Set <b>Project name</b> to " + code("DayFlow") + ". Leave Organization and Location as "
      "they are, then click <b>Create</b>. Wait a few seconds, then make sure the project picker at "
      "the top now shows <b>DayFlow</b>. If it doesn’t, click it and select DayFlow."),
    P("B. Describe DayFlow (“Branding”)", "h2"),
    g("In the search bar at the top, type " + code("Google Auth Platform") + " and open it. "
      "(Older screens call this section “OAuth consent screen”.) Click <b>Get started</b>."),
    g("Fill in <b>App Information</b>:",
      bullets([
          "<b>App name:</b> " + code("DayFlow"),
          "<b>User support email:</b> choose your email from the list.",
      ]),
      "Click <b>Next</b>."),
    g("Under <b>Audience</b>, choose <b>External</b>. This lets anyone with a Google account "
      "sign in, not only people in your organization. Click <b>Next</b>."),
    g("Under <b>Contact Information</b>, type your email address. Click <b>Next</b>, tick the box "
      "to agree to the Google API Services User Data Policy, click <b>Continue</b>, then "
      "<b>Create</b>."),
    P("C. Create the client (ID and secret)", "h2"),
    g("In the left-hand menu of Google Auth Platform, click <b>Clients</b>, then "
      "<b>+ Create client</b> (on older screens: Credentials → Create credentials → OAuth client ID)."),
    g("Set <b>Application type</b> to <b>Web application</b>. Set <b>Name</b> to "
      + code("DayFlow website") + ". Only you see this name."),
    g("Under <b>Authorized JavaScript origins</b>, click <b>+ Add URI</b> and paste:",
      code_block([f"{PUBLIC_URL}"])),
    g("Under <b>Authorized redirect URIs</b>, click <b>+ Add URI</b> and paste:",
      code_block([f"{PUBLIC_URL}/v1/auth/oauth/google/callback"])),
    g("Click <b>Create</b>. A window appears showing the <b>Client ID</b> and <b>Client secret</b>.",
      callout("copy", "Copy both values now",
              "Copy the <b>Client ID</b> (it ends in " + code(".apps.googleusercontent.com")
              + ") and the <b>Client secret</b> (it usually starts with " + code("GOCSPX-")
              + ") into your private notes. Label them “Google Client ID” and “Google Client "
              "secret”. Google may never show the secret again. If you lose it, you can "
              "create a new secret on the same client.")),
    P("D. Open it up to everyone (“Publish”)", "h2"),
    g("In the left-hand menu, click <b>Audience</b>. The <b>Publishing status</b> says "
      "<b>Testing</b>. In testing mode only people you list by hand can sign in. Click "
      "<b>Publish app</b>, then <b>Confirm</b>. The status changes to <b>In production</b>.",
      "DayFlow asks Google only for a person’s name, email address and profile picture, which "
      "Google treats as basic information. Publishing therefore does not need Google’s full "
      "app review."),
    g("<b>Optional but recommended:</b> in the left-hand menu, click <b>Branding</b> and fill in:",
      bullets([
          "<b>Application home page:</b> " + code(PUBLIC_URL),
          "<b>Authorized domains:</b> " + code("dayflow.my"),
          "<b>Privacy policy</b> and <b>Terms of service</b> links: see the note below.",
      ]),
      "Click <b>Save</b>."),
    callout("warn", "DayFlow does not have a privacy policy page yet",
            "Google wants links to a privacy policy and terms of service on DayFlow’s website "
            "before it will verify the DayFlow name and logo on its sign-in screen. Basic sign-in "
            "works without them, but users may see the web address instead of “DayFlow”. Ask Claude "
            "to create these two pages, then come back to Branding to add the links and click "
            "<b>Verify branding</b>. Google usually answers within a few business days."),
    callout("done", "Google is finished when you have:",
            "☐ Google Client ID&nbsp;&nbsp;&nbsp;☐ Google Client secret&nbsp;&nbsp;&nbsp;"
            "☐ Publishing status shows “In production”"),
    PageBreak(),
]

# ── Microsoft ─────────────────────────────────────────────────────────────────
m = Steps()
story += [
    P("Part 2 — Microsoft", "h1"),
    P("You will register DayFlow in the Microsoft Entra admin center. Entra is Microsoft’s name for "
      "its sign-in system. The setup below lets both work or school accounts and personal accounts "
      "(Outlook.com, Hotmail, Live, Xbox) sign in."),
    callout("tip", "What account do I need?",
            "You need a Microsoft account that belongs to an organization directory. If Udoshi Deiter Collective "
            "uses Microsoft 365 (Outlook or Teams for work email), use that work account. If you "
            "sign in and Microsoft says you have no directory or no access to App registrations, "
            "create a free Azure account at " + code("https://azure.microsoft.com/free")
            + ". It asks for a credit card to confirm your identity, but this setup costs nothing."),
    P("A. Register DayFlow", "h2"),
    m("Open " + code("https://entra.microsoft.com") + " and sign in."),
    m("In the left-hand menu, open <b>Entra ID</b> (on some screens: <b>Identity</b> → "
      "<b>Applications</b>), then click <b>App registrations</b>. You can also type “App "
      "registrations” into the search bar at the top."),
    m("Click <b>+ New registration</b> and fill in the form:",
      bullets([
          "<b>Name:</b> " + code("DayFlow") + ". People see this name when they sign in.",
          "<b>Supported account types:</b> choose the option that includes <b>both</b> "
          "organizations <b>and personal Microsoft accounts</b>. It reads approximately "
          "“Accounts in any organizational directory (Any Microsoft Entra ID tenant – "
          "Multitenant) and personal Microsoft accounts (e.g. Skype, Xbox)”.",
          "<b>Redirect URI:</b> in the first drop-down choose <b>Web</b>, then paste the address "
          "below into the box next to it.",
      ]),
      code_block([f"{PUBLIC_URL}/v1/auth/oauth/microsoft/callback"])),
    m("Click <b>Register</b>. DayFlow’s overview page opens.",
      callout("copy", "Copy the ID now",
              "On the overview page, copy <b>Application (client) ID</b>, which looks like "
              + code("1a2b3c4d-1111-2222-3333-444455556666") + ". Save it as “Microsoft "
              "Client ID”. You don’t need the “Directory (tenant) ID”.")),
    P("B. Create the secret", "h2"),
    m("In the left-hand menu (under <b>Manage</b>), click <b>Certificates &amp; secrets</b>, open "
      "the <b>Client secrets</b> tab and click <b>+ New client secret</b>."),
    m("For <b>Description</b>, type " + code("DayFlow website") + ". For <b>Expires</b>, choose "
      "the longest option offered (24 months). Click <b>Add</b>.",
      callout("copy", "Copy the secret now — it is shown only once",
              "A new row appears with two similar-looking columns. Copy the <b>Value</b> column, "
              "<b>not</b> the “Secret ID” column, and save it as “Microsoft Client secret”. "
              "After you leave the page, Microsoft hides the value permanently. <b>Also add a "
              "calendar reminder</b> about three weeks before the expiry date in that row. "
              "When the secret expires, Microsoft sign-in stops until you create a new secret "
              "here and hand it to DayFlow the same way.")),
    P("C. Let Microsoft confirm email addresses", "h2"),
    P("Work and school accounts can have email addresses that nobody has checked. A small extra "
      "setting asks Microsoft to vouch for the address. Without it, DayFlow refuses work and school "
      "accounts to keep accounts safe from impostors, and only personal Microsoft accounts can "
      "sign in."),
    m("In the left-hand menu, click <b>Token configuration</b>, then <b>+ Add optional claim</b>."),
    m("For <b>Token type</b>, choose <b>ID</b>. In the list, tick <b>email</b>, then scroll and "
      "also tick <b>xms_edov</b>. Click <b>Add</b>.",
      "If a pop-up asks to “Turn on the Microsoft Graph email permission”, tick that box and "
      "click <b>Add</b> again."),
    m("Check that the Token configuration page now lists both <b>email</b> and <b>xms_edov</b> "
      "under the ID token type."),
    callout("tip", "If some work accounts are told “Need admin approval”",
            "Some companies block their employees from signing in to outside apps until the "
            "company’s IT department approves them. This is normal and isn’t something you can "
            "change from DayFlow’s side. Those people can use another sign-in method."),
    callout("done", "Microsoft is finished when you have:",
            "☐ Microsoft Client ID&nbsp;&nbsp;&nbsp;☐ Microsoft Client secret (the Value)"
            "&nbsp;&nbsp;&nbsp;☐ email and xms_edov added under Token configuration"
            "&nbsp;&nbsp;&nbsp;☐ a calendar reminder before the secret expires"),
    PageBreak(),
]

# ── Apple ─────────────────────────────────────────────────────────────────────
a = Steps()
story += [
    P("Part 3 — Apple", "h1"),
    P("Apple has the most steps. You will create four things on Apple’s developer website: an "
      "<b>App ID</b>, a <b>Services ID</b> for the website, a <b>Key</b> and its key file. Apple "
      "requires a paid Apple Developer Program membership."),
    P("A. Join the Apple Developer Program (skip if already a member)", "h2"),
    a("Go to " + code("https://developer.apple.com/programs/enroll") + " and click "
      "<b>Start your enrollment</b>. Sign in with an Apple Account. Apple requires two-factor "
      "authentication to be turned on."),
    a("Choose how to enroll:",
      bullets([
          "<b>As an organization (recommended):</b> users see “Udoshi Deiter Collective”. This requires a free "
          "<b>D-U-N-S number</b> for the organization, which Apple’s enrollment page helps you "
          "look up or request. A new D-U-N-S number can take several days. Apple also offers "
          "<b>fee waivers for nonprofit organizations</b>, which are worth requesting.",
          "<b>As an individual:</b> faster, but your personal name is shown as the developer.",
      ]),
      "Pay the $99 annual fee. Approval can take from a few hours to a few days. Continue "
      "when Apple emails you that the membership is active."),
    P("B. Find your Team ID", "h2"),
    a("Go to " + code("https://developer.apple.com/account") + ", scroll to "
      "<b>Membership details</b>, and find <b>Team ID</b>, a 10-character code such as "
      + code("A1B2C3D4E5") + ".",
      callout("copy", "Copy the Team ID", "Save it as “Apple Team ID”.")),
    P("C. Create the App ID", "h2"),
    a("On the same Account page, click <b>Certificates, IDs &amp; Profiles</b>, then "
      "<b>Identifiers</b> in the left-hand menu. Click the blue <b>+</b> button."),
    a("Choose <b>App IDs</b> → <b>Continue</b>, choose type <b>App</b> → <b>Continue</b>, then fill in:",
      bullets([
          "<b>Description:</b> " + code("DayFlow"),
          "<b>Bundle ID:</b> keep <b>Explicit</b> selected and type " + code("my.dayflow.app"),
          "In the <b>Capabilities</b> list, tick <b>Sign in with Apple</b>. Leave everything "
          "else unticked.",
      ]),
      "Click <b>Continue</b>, then <b>Register</b>."),
    P("D. Create the Services ID (the website’s ID)", "h2"),
    a("Back on <b>Identifiers</b>, click <b>+</b> again. This time choose <b>Services IDs</b> → "
      "<b>Continue</b>, and fill in:",
      bullets([
          "<b>Description:</b> " + code("DayFlow") + ". People may see this name on Apple’s "
          "sign-in screen.",
          "<b>Identifier:</b> " + code("my.dayflow.web"),
      ]),
      "Click <b>Continue</b>, then <b>Register</b>.",
      callout("copy", "Save the Services ID", "Save " + code("my.dayflow.web")
              + " as “Apple Client ID (Services ID)”.")),
    a("Back on the Identifiers list, use the drop-down at the top right to switch from "
      "<b>App IDs</b> to <b>Services IDs</b>, then click <b>DayFlow (my.dayflow.web)</b>."),
    a("Tick <b>Sign in with Apple</b> and click the <b>Configure</b> button next to it. In the "
      "window that opens:",
      bullets([
          "<b>Primary App ID:</b> choose <b>DayFlow (my.dayflow.app)</b>.",
          "<b>Domains and Subdomains:</b> " + code("www.dayflow.my"),
          "<b>Return URLs:</b> paste the address below.",
      ]),
      code_block([f"{PUBLIC_URL}/v1/auth/oauth/apple/callback"]),
      "Click <b>Next</b>, then <b>Done</b>, then <b>Continue</b>, then <b>Save</b>."),
    callout("tip", "If Apple asks you to verify the domain",
            "Apple sometimes asks for proof that you control www.dayflow.my. It offers a small "
            "file to download, often named " + code("apple-developer-domain-association.txt")
            + ". If that happens, download the file and tell Claude where it is saved. Claude will "
            "put it on the website, and you then click <b>Verify</b>."),
    P("E. Create the key and download the key file", "h2"),
    a("In the left-hand menu, click <b>Keys</b>, then the blue <b>+</b> button."),
    a("For <b>Key Name</b>, type " + code("DayFlow Sign in with Apple") + ". Tick "
      "<b>Sign in with Apple</b> and click <b>Configure</b> next to it. Choose the Primary App ID "
      "<b>DayFlow (my.dayflow.app)</b> and click <b>Save</b>. Then click <b>Continue</b> and "
      "<b>Register</b>."),
    a("On the next page, click <b>Download</b>. A file named like "
      + code("AuthKey_ABC123DEFG.p8") + " goes to your Downloads folder.",
      callout("warn", "The key file can be downloaded only once",
              "Apple does not let you download it again. Leave it in Downloads, or move it "
              "into Documents, and don’t email it. If it’s lost, revoke the key on this page and "
              "create a new one.")),
    a("On the same page, find <b>Key ID</b>, a 10-character code that also appears in the file "
      "name (the part after “AuthKey_”).",
      callout("copy", "Save the Key ID", "Save it as “Apple Key ID”.")),
    callout("tip", "About “Hide My Email”",
            "Apple lets people hide their real email address behind a forwarding address ending in "
            + code("privaterelay.appleid.com") + ". DayFlow handles these addresses. If DayFlow later "
            "needs to send email to those users, Apple needs one more setting, “Sign in with Apple "
            "for Email Communication”. Claude can walk you through it when it’s needed."),
    callout("done", "Apple is finished when you have:",
            "☐ Apple Team ID&nbsp;&nbsp;&nbsp;☐ Services ID (my.dayflow.web)&nbsp;&nbsp;&nbsp;"
            "☐ Apple Key ID&nbsp;&nbsp;&nbsp;☐ the downloaded AuthKey_….p8 file"),
    PageBreak(),
]

# ── Handover ──────────────────────────────────────────────────────────────────
h = Steps()
story += [
    P("Part 4 — Handing the values to DayFlow", "h1"),
    P("DayFlow reads its settings from a private file named " + code(".env") + " in the DayFlow "
      "folder on this computer. The file name starts with a dot, which makes it hidden. "
      "The steps below add the values you collected. You can do this after any one company. "
      "You don’t have to wait until all three are done."),
    h("Open the <b>Files</b> app and go to <b>Home</b> → <b>Github</b> → <b>UDC</b> → "
      "<b>DayFlow</b>. Press <b>Ctrl + H</b> to show hidden files. A file named "
      + code(".env") + " appears."),
    h("Right-click " + code(".env") + " and choose <b>Open With</b> → <b>Text Editor</b>."),
    h("Press <b>Ctrl + F</b> and search for each name in the left column below. Each line already "
      "exists with nothing after the equals sign. Click right after the " + code("=")
      + " and paste the value, with no spaces and no quotation marks.",
      grid([
          ["Line in .env", "Paste this value"],
          [code("GOOGLE_CLIENT_ID="), "Google Client ID"],
          [code("GOOGLE_CLIENT_SECRET="), "Google Client secret"],
          [code("MICROSOFT_CLIENT_ID="), "Microsoft Client ID"],
          [code("MICROSOFT_CLIENT_SECRET="), "Microsoft Client secret (the Value)"],
          [code("APPLE_CLIENT_ID="), "Services ID, e.g. my.dayflow.web"],
          [code("APPLE_TEAM_ID="), "Apple Team ID"],
          [code("APPLE_KEY_ID="), "Apple Key ID"],
          [code("APPLE_PRIVATE_KEY="), "<b>Leave empty.</b> Claude fills this in from the key "
                                        "file, because it has to be converted first."],
      ], [2.4, 3.6])),
    h("If a line is missing (for example the MICROSOFT lines), add it on a new line at the end of "
      "the file, exactly as shown in the left column, followed by the value. Save with "
      "<b>Ctrl + S</b> and close the editor."),
    h("Tell Claude something like:",
      code_block(["The Google and Microsoft sign-in values are in .env.",
                  "The Apple key file is at ~/Downloads/AuthKey_ABC123DEFG.p8.",
                  "Please finish turning on sign-in."]),
      "Claude then fills in the Apple key and makes a small required database change. It "
      "refreshes and restarts DayFlow so the buttons appear, then tests each button on the live "
      "website. You never need to show Claude the secrets themselves."),
    h("Delete your private notes file (" + code("dayflow-signin-values.txt") + ") and empty the "
      "Trash. The values now live only in DayFlow’s protected settings file."),
    callout("warn", "Never put secrets in chat, email or a shared document",
            "The .env file stays on this computer and is excluded from GitHub. That is the only "
            "place the secrets belong."),
    CondPageBreak(3 * inch),
    P("If something goes wrong", "h1"),
    grid([
        ["What you see", "What it usually means", "Fix"],
        ["Google: “Error 400: redirect_uri_mismatch”",
         "The return address registered at Google doesn’t exactly match DayFlow’s.",
         "Google Auth Platform → Clients → DayFlow website. Re-paste the address from page 2. "
         "Check for https and no trailing slash."],
        ["Google: “Access blocked: … has not completed the Google verification process”",
         "The app is still in Testing mode.",
         "Google Auth Platform → Audience → <b>Publish app</b> (Part 1, step 13)."],
        ["Microsoft: an error code starting “AADSTS50011”",
         "The return address doesn’t match.",
         "App registrations → DayFlow → <b>Authentication</b>. Check the Web redirect URI."],
        ["Microsoft: “AADSTS7000215: Invalid client secret”",
         "The Secret ID was copied instead of the Value, or the secret expired.",
         "Create a new client secret, copy its <b>Value</b>, and update .env."],
        ["Microsoft: “Need admin approval”",
         "That person’s employer blocks outside apps.",
         "Nothing to fix on DayFlow’s side. They can use another sign-in method or ask their IT "
         "department."],
        ["Microsoft work account: message about confirming the email address",
         "The xms_edov setting is missing.",
         "Redo Part 2, section C."],
        ["Apple: “invalid_client” or “invalid_request”",
         "The Services ID, domain or return address doesn’t match.",
         "Recheck Part 3, step 8. The domain is www.dayflow.my and the return address is "
         "copied exactly."],
        ["No button appears on DayFlow’s sign-in page",
         "DayFlow hasn’t been restarted with the new values, or a value is missing.",
         "Tell Claude. It can check which providers DayFlow sees as turned on."],
    ], [1.9, 2.1, 2.5]),
    Spacer(1, 10),
    P("Words used in this guide", "h2"),
    grid([
        ["Word", "Meaning"],
        ["Client ID", "DayFlow’s public name tag at Google, Microsoft or Apple."],
        ["Client secret / key", "DayFlow’s private password with that company. Keep it secret."],
        ["Redirect URI / return URL", "The DayFlow web address the company sends people back to "
                                      "after sign-in."],
        ["Tenant / directory", "Microsoft’s word for an organization’s account space."],
        ["Services ID", "Apple’s name for a website that uses Sign in with Apple."],
        [".env", "DayFlow’s private settings file on this computer."],
    ], [1.9, 4.6]),
]

# Never strand a sub-heading at the foot of a page: break first if a step can't follow it.
story = [x for item in story for x in (
    [CondPageBreak(1.3 * inch), item]
    if isinstance(item, Paragraph) and item.style.name == "h2" else [item])]

doc = SimpleDocTemplate(OUT, pagesize=letter, leftMargin=inch, rightMargin=inch,
                        topMargin=0.85 * inch, bottomMargin=0.95 * inch,
                        title="DayFlow — Setting up Sign in with Google, Microsoft and Apple",
                        author="Udoshi Deiter Collective",
                        subject="Step-by-step OAuth provider registration guide")
doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
print("wrote", OUT)
