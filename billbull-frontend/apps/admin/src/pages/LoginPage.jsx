import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { errorMessage, platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Activity, Bug, Database, KeyRound, ShieldCheck } from 'lucide-react';
import { Alert, Button, Field, Input } from '../ui/kit';

const FEATURES = [
  [Activity, 'Live presence', 'Who is signed in at every client, on which device.'],
  [Bug, 'Error intelligence', 'Faults explained in ERP terms, grouped and triaged.'],
  [Database, 'Database console', 'Guarded, audited access through each client agent.'],
  [ShieldCheck, 'Tamper-evident audit', 'Every action hash-chained and append-only.'],
];

/**
 * Three steps: password → (first time) scan the QR code and confirm a code → (afterwards) the
 * six-digit code from the authenticator app. Each step's challenge is valid for five minutes.
 */
export default function LoginPage() {
  const { completeSignIn } = useAuth();
  const [step, setStep] = useState({ stage: 'PASSWORD' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState('');

  useEffect(() => {
    if (step.stage === 'MFA_SETUP' && step.otpauthUri) {
      QRCode.toDataURL(step.otpauthUri, { margin: 1, width: 200 }).then(setQr).catch(() => setQr(''));
    }
  }, [step]);

  const submitPassword = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await platformApi.login(email.trim(), password);
      setPassword('');
      if (r.stage === 'DONE') completeSignIn(r);
      else setStep(r);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = step.stage === 'MFA_SETUP'
        ? await platformApi.enrollMfa(step.challenge, code.trim())
        : await platformApi.verifyMfa(step.challenge, code.trim());
      completeSignIn(r);
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      if (err?.response?.data?.code === 'CHALLENGE_EXPIRED') setStep({ stage: 'PASSWORD' });
    } finally {
      setBusy(false);
      setCode('');
    }
  };

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-[#0b1220] p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-[#F5C742]/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-20 h-96 w-96 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#F8D56B] to-[#F0B90B] font-extrabold text-slate-900">BB</span>
          <span className="text-lg font-semibold">BillBull Platform</span>
        </div>
        <div className="relative mt-auto max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">Every BillBull client, <span className="text-[#F5C742]">one control center.</span></h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">Plans, health, live usage, errors, backups and support access for every shop, from a single place.</p>
          <ul className="mt-8 space-y-4">
            {FEATURES.map(([Icon, title, text]) => (
              <li key={title} className="flex gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-[#F5C742] ring-1 ring-inset ring-white/10"><Icon className="h-4 w-4" /></span>
                <span><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-slate-400">{text}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mt-12 text-xs text-slate-500">admin.billbull.app · staff only</div>
      </aside>

      <div className="flex items-center justify-center bg-gradient-to-b from-[#FFF8E7] to-white p-6 lg:bg-none">
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5C742] font-extrabold text-slate-900">BB</span>
            <span className="text-lg font-semibold text-slate-900">BillBull Platform</span>
          </div>
          <span className="mb-4 hidden h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white lg:inline-flex"><KeyRound className="h-5 w-5" /></span>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{step.stage === 'PASSWORD' ? 'Sign in' : 'Two-step sign-in'}</h1>
          <p className="mt-1 text-sm text-slate-500">Staff sign-in. Client accounts sign in on their own site.</p>
        </div>

        {step.stage === 'PASSWORD' && (
          <form onSubmit={submitPassword} className="space-y-4">
            <Field label="Email">
              <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </Field>
            <Field label="Password">
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            <Alert>{error}</Alert>
            <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</Button>
          </form>
        )}

        {(step.stage === 'MFA' || step.stage === 'MFA_SETUP') && (
          <form onSubmit={submitCode} className="space-y-4">
            {step.stage === 'MFA_SETUP' ? (
              <>
                <Alert kind="info">Two-step sign-in is required. Scan this code with an authenticator app (Google or Microsoft Authenticator, 1Password…), then enter the six-digit code it shows.</Alert>
                {qr && <img src={qr} alt="Authenticator QR code" className="mx-auto h-48 w-48" />}
                <p className="break-all text-center font-mono text-xs text-slate-500">{step.secret}</p>
              </>
            ) : (
              <p className="text-sm text-slate-600">Enter the six-digit code from your authenticator app.</p>
            )}
            <Field label="Code">
              <Input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
            </Field>
            <Alert>{error}</Alert>
            <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Verifying…' : 'Sign in'}</Button>
            <button type="button" className="w-full text-xs text-slate-500 hover:text-slate-700" onClick={() => { setStep({ stage: 'PASSWORD' }); setError(''); }}>
              Start again
            </button>
          </form>
        )}
      </div>
      </div>
    </div>
  );
}
