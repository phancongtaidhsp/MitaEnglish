import Link from "next/link";
import { Logo } from "@/components/app/logo";

export const metadata = { title: "Privacy" };

/**
 * Public privacy notice. It describes only what this app actually does. Operator and contact as chosen
 * by the person who runs vocab.keocaulong.com (2026-12-20).
 */
const OPERATOR_NAME = "the VocabFlow operator";
const CONTACT_EMAIL = "phancongtaicntt2@gmail.com";
const LAST_UPDATED = "20 December 2026";

const sections: { title: string; body: React.ReactNode }[] = [
  {
    title: "Who runs this service",
    body: (
      <p>
        VocabFlow on this server is run by {OPERATOR_NAME}. For questions about your data, write to{" "}
        <a href={`mailto:${CONTACT_EMAIL}`} className="font-medium underline underline-offset-2">
          {CONTACT_EMAIL}
        </a>
        .
      </p>
    ),
  },
  {
    title: "What we store",
    body: (
      <ul>
        <li>
          <b>Your account:</b> email address and whether you confirmed it, name, role, whether an administrator gave you AI access, and when
          you signed up and last signed in. Your password is stored only as a salted scrypt hash, never in readable form.
        </li>
        <li>
          <b>Google sign-in (if you use it):</b> your Google account identifier, email address, whether Google verified it, your name and
          the address of your profile picture.
        </li>
        <li>
          <b>Your learning data:</b> the words you add, reviews and their schedule, practice answers, progress, streaks and XP, collections,
          notes, learning paths, settings, imports, and conversations with the AI tutor.
        </li>
        <li>
          <b>Signed-in devices:</b> a random session identifier (stored only as a hash), the browser&apos;s user-agent text, and when the
          session was created and last used.
        </li>
        <li>
          <b>Sign-in protection:</b> failed sign-ins, every sign-up and every request for a password reset or confirmation email, recorded
          as SHA-256 hashes of the email address, the network address or the account identifier (not in readable form). Records older than
          24 hours are removed the next time one is recorded.
        </li>
        <li>
          <b>Email links:</b> for each confirmation or password reset link we send, a SHA-256 hash of its code, the address it was sent to
          and when it expires (24 hours for confirmation, 1 hour for a reset). A link is deleted when it is used or replaced by a newer one;
          expired links are cleared the next time any link is sent.
        </li>
        <li>
          <b>Backups:</b> copies of your own data made before a restore or a bulk delete, kept on the server (at most 10).
        </li>
      </ul>
    ),
  },
  {
    title: "Emails",
    body: (
      <p>
        We send email only to confirm your address and, when a password reset is requested for your address, a reset link: no newsletters,
        marketing or tracking images. Emails are delivered through the email service the operator configured, which receives your address
        and the content of the email. The links in them work once and expire.
      </p>
    ),
  },
  {
    title: "Cookies",
    body: (
      <ul>
        <li>
          <code>vf_session</code> keeps you signed in. It lasts 30 days and is extended while you keep using the app. It cannot be read by
          page scripts.
        </li>
        <li>Three short-lived cookies (10 minutes) are used only while you sign in with Google.</li>
        <li>There are no advertising or analytics cookies, and no third-party trackers.</li>
      </ul>
    ),
  },
  {
    title: "AI features",
    body: (
      <p>
        AI features work only for accounts an administrator has granted access. When you use one, the text it needs — for example your
        sentence, the word you are studying, text you import, your tutor message with the recent messages of that conversation, the words
        you find difficult and a short summary of your learning profile — is sent to the AI provider the administrator configured. Without
        AI access nothing is sent. The app records the cost of each AI request so the server&apos;s budget can be enforced.
      </p>
    ),
  },
  {
    title: "Who can see your data",
    body: (
      <ul>
        <li>Other learners cannot see your data. The shared word library is the same for everyone and is edited by administrators.</li>
        <li>
          Administrators see the list of accounts (email and whether it is confirmed, name, role, AI access, sign-up and last sign-in dates)
          and can disable, reset the password of, or delete an account.
        </li>
        <li>Whoever operates the server can access its database and files.</li>
        <li>Server logs do not contain your learning content, email address, password or session cookie.</li>
      </ul>
    ),
  },
  {
    title: "Your choices",
    body: (
      <ul>
        <li>
          Download your data at any time from <b>Account → Download my data first</b> or <b>Settings → Backup &amp; data</b>.
        </li>
        <li>
          Change your password and sign out other devices on the Account page. If you forget it, ask for a reset link on the sign-in page.
        </li>
        <li>
          <b>Delete your account</b> on the Account page. Deletion is immediate and permanent: your account and all your data, including
          your own backups on the server, are removed. The cost records of AI requests you made are kept without any link to you, so the
          server&apos;s budget stays correct. Backups of the whole database are not changed: copies the operator makes when upgrading the
          app are kept until the operator deletes them, and the hosting provider&apos;s automatic backups and snapshots (if the app is
          hosted) are kept for their retention period.
        </li>
      </ul>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <div className="bg-background min-h-dvh px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <Link href="/" aria-label="VocabFlow" className="inline-block">
          <Logo />
        </Link>
        <main className="bg-card mt-6 rounded-2xl border p-6 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">Privacy</h1>
          <p className="text-muted-foreground mt-1 text-[13px]">Last updated {LAST_UPDATED}</p>
          <div className="mt-6 space-y-6 text-[14.5px] leading-relaxed">
            {sections.map((s) => (
              <section key={s.title} className="space-y-2 [&_li]:mt-1.5 [&_ul]:list-disc [&_ul]:pl-5">
                <h2 className="text-[16px] font-semibold">{s.title}</h2>
                {s.body}
              </section>
            ))}
          </div>
        </main>
      </div>
    </div>
  );
}
