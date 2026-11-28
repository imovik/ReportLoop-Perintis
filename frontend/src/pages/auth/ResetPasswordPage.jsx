import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthShell } from '../../components/AuthShell.jsx';
import { PasswordField } from '../../components/PasswordField.jsx';
import { getSession, resetAccountPassword, ROLE_HOME, ROLE_LOGIN } from '../../services/auth.js';
import { useAppStore } from '../../store/useAppStore.js';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const pushToast = useAppStore((s) => s.pushToast);

  const role = searchParams.get('role') === 'admin' ? 'admin' : 'user';
  const [session] = useState(() => getSession());
  const ownSession = session?.role === role ? session : null;
  const fromProfile = searchParams.get('from') === 'profil' && Boolean(ownSession);
  const [identifier, setIdentifier] = useState(() => (fromProfile ? ownSession.id : ''));
  const [email, setEmail] = useState(() => (fromProfile && role === 'user' ? ownSession.email || '' : ''));
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successInfo, setSuccessInfo] = useState(null);

  const isAdmin = role === 'admin';
  const backHref = fromProfile ? `${ROLE_HOME[role]}#profil` : ROLE_LOGIN[role] || '/masuk';
  const backText = fromProfile ? 'Kembali ke Profil' : 'Kembali ke halaman masuk';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessInfo(null);
    setSubmitting(true);

    try {
      const result = await resetAccountPassword(role, {
        identifier,
        email,
        newPassword,
        confirmPassword,
      });
      setSuccessInfo(result);
      setNewPassword('');
      setConfirmPassword('');
      pushToast('Kata sandi berhasil diperbarui.', 'success');
    } catch (err) {
      setErrorMsg(err?.message || 'Gagal memulihkan kata sandi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      role={role}
      allowSignedIn={fromProfile}
      title="Pulihkan Kata Sandi"
      subtitle={
        isAdmin
          ? 'Isi email petugas yang terdaftar, lalu buat kata sandi baru.'
          : 'Isi NIM dan email yang terdaftar, lalu buat kata sandi baru.'
      }
    >
      {successInfo ? (
        <div role="status" className="card p-4 space-y-3">
          <p className="font-bold">Kata sandi berhasil diperbarui.</p>
          <p className="text-sm text-[var(--ink-soft)]">
            Akun <span className="font-mono font-semibold">{successInfo.id}</span> memakai kata sandi baru mulai sekarang.
          </p>
          <Link to={backHref} className="btn btn-primary w-full">
            {backText}
          </Link>
        </div>
      ) : (
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-[var(--danger-line)] bg-[var(--danger-soft)] px-4 py-3 text-sm font-semibold text-[var(--danger-ink)]"
          >
            {errorMsg}
          </div>
        )}

        {isAdmin ? (
          <div>
            <label htmlFor="reset-admin-email" className="label">
              Email Admin Terdaftar
            </label>
            <input
              id="reset-admin-email"
              name="identifier"
              type="email"
              autoComplete="email"
              placeholder="admin@polindra.ac.id"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className="field"
              disabled={submitting}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label htmlFor="reset-nim" className="label">
                NIM Mahasiswa
              </label>
              <input
                id="reset-nim"
                name="identifier"
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={12}
                placeholder="Nomor induk mahasiswa"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value.replace(/\D+/g, '').slice(0, 12))}
                className="field font-mono"
                disabled={submitting}
              />
            </div>

            <div>
              <label htmlFor="reset-email" className="label">
                Email Terdaftar
              </label>
              <input
                id="reset-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="nama@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="field"
                disabled={submitting}
              />
            </div>
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label htmlFor="reset-new-password" className="label">
              Kata Sandi Baru
            </label>
            <PasswordField
              id="reset-new-password"
              name="newPassword"
              placeholder="Minimal 8 karakter"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div>
            <label htmlFor="reset-confirm-password" className="label">
              Konfirmasi Kata Sandi Baru
            </label>
            <PasswordField
              id="reset-confirm-password"
              name="confirmPassword"
              placeholder="Ulangi kata sandi baru"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={submitting}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="btn btn-primary w-full min-h-[44px]"
        >
          {submitting ? 'Memperbarui kata sandi...' : 'Simpan Kata Sandi Baru'}
        </button>
      </form>
      )}

      {!successInfo && (
        <div className="mt-6 pt-5 border-t border-[var(--line)] flex justify-center">
          <Link to={backHref} className="btn btn-ghost w-full">
            {backText}
          </Link>
        </div>
      )}
    </AuthShell>
  );
}
