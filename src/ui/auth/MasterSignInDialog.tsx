/** @jsxImportSource preact */
import { LogIn, LogOut, UserRound, X } from 'lucide-react';
import { useEffect, useState } from 'preact/hooks';
import { useStream } from '../../core/hooks/useStream';
import type { SupabaseSessionConfig } from '../../domain/p2p/supabaseSession';
import {
  initializeSupabaseMasterAuth,
  signInSupabaseMaster,
  signInSupabaseMasterByEmail,
  signOutSupabaseMaster,
  supabaseMasterAuth$
} from '../../services/supabaseClient';
import { Button, Dialog, IconButton, Notice, TextControl, Toolbar } from '../components/common';
import styles from './MasterSignInDialog.module.css';

export function MasterAccountControl({ config }: { config: SupabaseSessionConfig }) {
  const auth = useStream(supabaseMasterAuth$);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void initializeSupabaseMasterAuth(config);
  }, [config.publishableKey, config.url]);

  const label = auth.status === 'signedIn' ? auth.email || 'Аккаунт' : auth.status === 'loading' ? 'Проверяем…' : 'Войти';
  return (
    <>
      <Button
        className={styles.accountButton}
        variant="ghost"
        size="xs"
        noWrap
        iconBefore={auth.status === 'signedIn' ? <UserRound size={13} aria-hidden="true" /> : <LogIn size={13} aria-hidden="true" />}
        disabled={auth.status === 'loading'}
        onClick={() => setOpen(true)}
      >
        <span>{label}</span>
      </Button>
      {open && <MasterSignInDialog config={config} onClose={() => setOpen(false)} />}
    </>
  );
}

export function MasterSignInDialog({ config, onClose }: { config: SupabaseSessionConfig; onClose: () => void }) {
  const auth = useStream(supabaseMasterAuth$);
  const [email, setEmail] = useState('');
  const [emailSent, setEmailSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void initializeSupabaseMasterAuth(config);
  }, [config.publishableKey, config.url]);

  const signInGoogle = async () => {
    setError('');
    setBusy(true);
    try {
      await signInSupabaseMaster(config, window.location.href);
    } catch {
      setBusy(false);
      setError('Не удалось открыть вход через Google.');
    }
  };

  const signInEmail = async () => {
    if (!email.trim()) return;
    setError('');
    setBusy(true);
    try {
      await signInSupabaseMasterByEmail(config, email, window.location.href);
      setEmailSent(true);
    } catch (failure) {
      setError(emailSignInErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setError('');
    setBusy(true);
    try {
      await signOutSupabaseMaster(config);
      onClose();
    } catch {
      setBusy(false);
      setError('Не удалось выйти из аккаунта.');
    }
  };

  return (
    <Dialog
      aria-label="Аккаунт мастера"
      className={styles.shell}
      title="Аккаунт мастера"
      actions={<IconButton variant="ghost" size="sm" aria-label="Закрыть" title="Закрыть" onClick={onClose}><X size={17} aria-hidden="true" /></IconButton>}
      onClose={onClose}
    >
      <div className={styles.content}>
        <p>Вход нужен для резервных копий миров. Играть по сети можно без аккаунта.</p>
        {auth.status === 'error' && <Notice tone="warning" role="status">Не удалось проверить аккаунт. Проверьте соединение и попробуйте войти снова.</Notice>}
        {error && <Notice tone="error" role="alert">{error}</Notice>}
        {auth.status === 'signedIn' ? (
          <div className={styles.account}>
            <Notice tone="success">Вы вошли как {auth.email || 'мастер'}.</Notice>
            <Toolbar><Button variant="ghost" iconBefore={<LogOut size={15} aria-hidden="true" />} disabled={busy} onClick={() => void signOut()}>Выйти</Button></Toolbar>
          </div>
        ) : (
          <>
            <div className={styles.provider}>
              <Button variant="primary" fullWidth iconBefore={<LogIn size={16} aria-hidden="true" />} disabled={busy} onClick={() => void signInGoogle()}>
                Войти через Google
              </Button>
            </div>
            <div className={styles.divider}>или по почте</div>
            {emailSent ? (
              <Notice tone="success">Запрос принят сервисом входа. Проверьте почту и спам; доставка письма может занять несколько минут.</Notice>
            ) : (
              <div className={styles.email}>
                <TextControl
                  type="email"
                  autoComplete="email"
                  aria-label="Почта мастера"
                  placeholder="name@example.com"
                  value={email}
                  onInput={(event) => setEmail(event.currentTarget.value)}
                />
                <Button fullWidth disabled={busy || !email.trim()} onClick={() => void signInEmail()}>Отправить ссылку</Button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function emailSignInErrorMessage(failure: unknown): string {
  const fallback = 'Не удалось отправить ссылку для входа.';
  if (!failure || typeof failure !== 'object') return fallback;
  const { code, status } = failure as { code?: unknown; status?: unknown };
  // Only documented public error codes/status are shown. Provider messages may
  // contain addresses or configuration details and are deliberately omitted.
  const reasons: Record<string, string> = {
    over_email_send_rate_limit: 'Слишком много запросов на письмо. Повторите позже.',
    over_request_rate_limit: 'Слишком много запросов. Повторите позже.',
    email_provider_disabled: 'Вход по почте отключён у сервиса входа.',
    email_address_not_authorized: 'Отправка на этот адрес не разрешена почтовым провайдером.',
    email_address_invalid: 'Проверьте адрес почты.',
    captcha_failed: 'Сервис входа не принял проверку CAPTCHA.',
    request_timeout: 'Сервис входа не ответил вовремя. Повторите позже.'
  };
  const knownCode = typeof code === 'string' && Object.hasOwn(reasons, code) ? code : null;
  const publicStatus = typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : null;
  const diagnostics = [knownCode, publicStatus ? `HTTP ${publicStatus}` : null].filter(Boolean).join(', ');
  return [fallback, knownCode ? reasons[knownCode] : '', diagnostics ? `(${diagnostics})` : ''].filter(Boolean).join(' ');
}
