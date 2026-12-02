// Email. Uses Resend's HTTP API when RESEND_API_KEY is set; otherwise records messages in memory and logs them,
// which is what development and tests use.
export function createMailer({ apiKey = process.env.RESEND_API_KEY, from = process.env.MAIL_FROM || "Passdown <alerts@passdown.app>", log = console.log } = {}) {
  const outbox = [];
  return {
    outbox,
    configured: Boolean(apiKey),
    async send({ to, subject, text }) {
      outbox.push({ to, subject, text, at: new Date().toISOString() });
      if (outbox.length > 200) outbox.shift();
      if (!apiKey) { log(`[mail:dev] to=${to} subject=${JSON.stringify(subject)}\n${text}\n`); return { dev: true }; }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      if (!res.ok) throw new Error(`Email provider responded ${res.status}`);
      return res.json();
    },
  };
}
