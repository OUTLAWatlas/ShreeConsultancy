// Thin wrapper around Resend's HTTP API. No SDK dependency — just fetch.
// Swap the body of sendEmail() if you pick a different provider (Postmark,
// SES, etc.); every caller only depends on this one function's shape.
//
// Takes `env` because a Worker has no process.env — secrets arrive on the
// request's environment instead.
export async function sendEmail(env, { to, subject, html, attachments = [] }) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    // Tagged with a status so the handler surfaces this message instead of
    // a bare 500 — email is configuration, and "it isn't set up" is
    // something the person clicking Send needs to read.
    const err = new Error(
      'Email is not configured — set RESEND_API_KEY and EMAIL_FROM on the Worker.'
    );
    err.status = 503;
    throw err;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to,
      subject,
      html,
      // Resend takes either a `path` URL it fetches itself, or raw base64
      // content. Support both: a stored file passes a signed /files/raw
      // URL, while a PDF that only exists in the browser has to send its
      // bytes. The regex strips the data: URI prefix jsPDF emits.
      attachments: attachments.map((a) =>
        a.path
          ? { filename: a.filename, path: a.path }
          : { filename: a.filename, content: a.content.replace(/^data:.*;base64,/, '') }
      ),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend API error: ${res.status} ${JSON.stringify(data)}`);
  return data;
}
