import { useEffect, useState } from 'react';
import { ArrowLeft, Copy, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, authHeaders } from '../../lib/api';

interface IntegrationToken {
  id: string;
  name: string;
  key_prefix: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  request_limit: number;
  request_count: number;
  last_used_at: string | null;
}

interface TokenDraft {
  request_limit: string;
  expires_at: string;
}

const dateInputValue = (iso: string) => {
  const date = new Date(iso);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

const defaultExpiry = () => {
  const date = new Date();
  date.setDate(date.getDate() + 90);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

export function AdminTokensPage() {
  const navigate = useNavigate();
  const [tokens, setTokens] = useState<IntegrationToken[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TokenDraft>>({});
  const [name, setName] = useState('');
  const [requestLimit, setRequestLimit] = useState('1000');
  const [expiresAt, setExpiresAt] = useState(defaultExpiry);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);

  const loadTokens = async () => {
    const response = await fetch(`${API_BASE}/api/admin/integration-tokens`, { headers: await authHeaders() });
    if (!response.ok) throw new Error((await response.json()).detail || 'Could not load partner tokens.');
    const data: IntegrationToken[] = await response.json();
    setTokens(data);
    setDrafts(Object.fromEntries(data.map((token) => [token.id, {
      request_limit: String(token.request_limit),
      expires_at: dateInputValue(token.expires_at),
    }])));
  };

  useEffect(() => {
    loadTokens().catch((error: Error) => setNotice({ error: true, message: error.message }));
  }, []);

  const createToken = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    setNewToken(null);
    try {
      const response = await fetch(`${API_BASE}/api/admin/integration-tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({
          name,
          request_limit: Number(requestLimit),
          expires_at: new Date(expiresAt).toISOString(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Could not create partner token.');
      setNewToken(data.token);
      setName('');
      setNotice({ error: false, message: 'Token created. Copy the secret now; it will not be shown again.' });
      await loadTokens();
    } catch (error) {
      setNotice({ error: true, message: error instanceof Error ? error.message : 'Could not create partner token.' });
    } finally {
      setBusy(false);
    }
  };

  const saveToken = async (token: IntegrationToken) => {
    const draft = drafts[token.id];
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`${API_BASE}/api/admin/integration-tokens/${token.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({
          request_limit: Number(draft.request_limit),
          expires_at: new Date(draft.expires_at).toISOString(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Could not update token.');
      await loadTokens();
      setNotice({ error: false, message: `Updated ${token.name}.` });
    } catch (error) {
      setNotice({ error: true, message: error instanceof Error ? error.message : 'Could not update token.' });
    } finally {
      setBusy(false);
    }
  };

  const revokeToken = async (token: IntegrationToken) => {
    if (!window.confirm(`Revoke API access for “${token.name}”? This cannot be undone.`)) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`${API_BASE}/api/admin/integration-tokens/${token.id}/revoke`, {
        method: 'POST',
        headers: await authHeaders(),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Could not revoke token.');
      await loadTokens();
      setNotice({ error: false, message: `Revoked ${token.name}.` });
    } catch (error) {
      setNotice({ error: true, message: error instanceof Error ? error.message : 'Could not revoke token.' });
    } finally {
      setBusy(false);
    }
  };

  const copyToken = async () => {
    if (!newToken) return;
    await navigator.clipboard.writeText(newToken);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <main className="min-h-screen bg-bg-base text-text-base p-5 md:p-10">
      <div className="max-w-6xl mx-auto">
        <button onClick={() => navigate('/admin')} className="flex items-center gap-2 text-text-muted hover:text-text-base mb-8">
          <ArrowLeft className="w-4 h-4" /> Admin Panel
        </button>
        <header className="mb-8">
          <div className="flex items-center gap-3 mb-2"><KeyRound className="w-6 h-6 text-accent-primary" /><h1 className="text-3xl font-bold">Partner API tokens</h1></div>
          <p className="text-text-muted">Issue separate credentials to partners. Limits count authenticated assessment create and result lookup requests.</p>
        </header>

        {notice && <div role="status" className={`mb-6 rounded-xl border p-4 ${notice.error ? 'border-rose-500/30 bg-rose-500/10 text-rose-400' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'}`}>{notice.message}</div>}

        {newToken && <section className="mb-8 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5" aria-label="New API token">
          <div className="flex gap-3"><ShieldAlert className="w-5 h-5 shrink-0 text-amber-400" /><div className="min-w-0 flex-1">
            <h2 className="font-semibold text-amber-300">Copy this secret now</h2>
            <p className="text-sm text-text-muted mt-1">The secret is shown only once. Send it to the partner through your approved secure channel.</p>
            <div className="mt-3 flex gap-2"><code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-bg-base p-3 text-sm">{newToken}</code><button onClick={copyToken} className="shrink-0 rounded-lg border border-border-muted px-3 hover:bg-bg-hover" aria-label="Copy API token"><Copy className="w-4 h-4" />{copied ? 'Copied' : 'Copy'}</button></div>
          </div></div>
        </section>}

        <form onSubmit={createToken} className="mb-10 rounded-2xl border border-border-muted bg-bg-panel p-6">
          <h2 className="text-lg font-semibold mb-4">Create partner token</h2>
          <div className="grid gap-4 md:grid-cols-4 items-end">
            <label className="text-sm text-text-muted">Partner name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 block w-full rounded-lg border border-border-subtle bg-bg-input px-3 py-2 text-text-base" placeholder="SwiftHyre" /></label>
            <label className="text-sm text-text-muted">Request limit<input required type="number" min="1" max="1000000000" value={requestLimit} onChange={(event) => setRequestLimit(event.target.value)} className="mt-1 block w-full rounded-lg border border-border-subtle bg-bg-input px-3 py-2 text-text-base" /></label>
            <label className="text-sm text-text-muted">Expires at<input required type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} className="mt-1 block w-full rounded-lg border border-border-subtle bg-bg-input px-3 py-2 text-text-base" /></label>
            <button disabled={busy} className="rounded-lg bg-accent-primary px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? 'Working…' : 'Create token'}</button>
          </div>
          <p className="mt-3 text-xs text-text-muted">One request is counted for each authenticated API call, whether it succeeds or returns a validation error. Exhausted tokens receive HTTP 429.</p>
        </form>

        <section className="rounded-2xl border border-border-muted bg-bg-panel p-6">
          <div className="flex items-center justify-between mb-4"><h2 className="text-lg font-semibold">Issued tokens</h2><button onClick={() => loadTokens().catch((error: Error) => setNotice({ error: true, message: error.message }))} className="flex items-center gap-2 rounded-lg border border-border-muted px-3 py-2 text-sm hover:bg-bg-hover"><RefreshCw className="w-4 h-4" />Refresh</button></div>
          <div className="space-y-4">
            {tokens.map((token) => {
              const revoked = Boolean(token.revoked_at);
              const expired = new Date(token.expires_at).getTime() <= Date.now();
              const draft = drafts[token.id];
              return <article key={token.id} className="rounded-xl border border-border-subtle bg-bg-base p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h3 className="font-semibold">{token.name} <span className="ml-2 font-mono text-xs text-text-muted">{token.key_prefix}…</span></h3><p className="mt-1 text-xs text-text-muted">Created by {token.created_by} · {new Date(token.created_at).toLocaleString()}</p></div>
                  <span className={`rounded-full px-2.5 py-1 text-xs ${revoked ? 'bg-rose-500/10 text-rose-400' : expired ? 'bg-amber-500/10 text-amber-400' : 'bg-emerald-500/10 text-emerald-400'}`}>{revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}</span>
                </div>
                <div className="my-4 grid gap-3 text-sm sm:grid-cols-3"><div><span className="text-text-muted">Usage:</span> {token.request_count.toLocaleString()} / {token.request_limit.toLocaleString()} requests</div><div><span className="text-text-muted">Last used:</span> {token.last_used_at ? new Date(token.last_used_at).toLocaleString() : 'Never'}</div><div><span className="text-text-muted">Expires:</span> {new Date(token.expires_at).toLocaleString()}</div></div>
                {!revoked && draft && <div className="flex flex-wrap items-end gap-3 border-t border-border-subtle pt-4">
                  <label className="text-xs text-text-muted">Request limit<input type="number" min="1" max="1000000000" value={draft.request_limit} onChange={(event) => setDrafts({ ...drafts, [token.id]: { ...draft, request_limit: event.target.value } })} className="mt-1 block w-44 rounded-lg border border-border-subtle bg-bg-input px-3 py-2 text-sm text-text-base" /></label>
                  <label className="text-xs text-text-muted">Expiry<input type="datetime-local" value={draft.expires_at} onChange={(event) => setDrafts({ ...drafts, [token.id]: { ...draft, expires_at: event.target.value } })} className="mt-1 block rounded-lg border border-border-subtle bg-bg-input px-3 py-2 text-sm text-text-base" /></label>
                  <button disabled={busy} onClick={() => saveToken(token)} className="rounded-lg border border-border-muted px-4 py-2 text-sm hover:bg-bg-hover disabled:opacity-50">Save changes</button>
                  <button disabled={busy} onClick={() => revokeToken(token)} className="rounded-lg border border-rose-500/30 px-4 py-2 text-sm text-rose-400 hover:bg-rose-500/10 disabled:opacity-50">Revoke</button>
                </div>}
              </article>;
            })}
            {tokens.length === 0 && <p className="py-8 text-center text-sm text-text-muted">No partner API tokens have been issued.</p>}
          </div>
        </section>
      </div>
    </main>
  );
}
