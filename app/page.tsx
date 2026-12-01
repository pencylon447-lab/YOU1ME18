'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import { ArrowDown, ArrowUpRight, Check, CheckCheck, Clock3, Heart, LockKeyhole, LogOut, Mail, MessageCircleHeart, Moon, Shield, Sparkles, Sun, Trash2, Wifi, WifiOff } from 'lucide-react';

type ChatMessage = {
  id: string; sender_id: string; recipient_id: string; body: string;
  created_at: string; sender_expires_at: string; read_at: string | null; receiver_expires_at: string | null;
};
type SessionState = { id: number; active: boolean; ended_at: string | null };
const allowedEmails = ['pencylon447@gmail.com', 'rehanv447@gmail.com'];
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
let supabase: SupabaseClient | null = null;
if (supabaseUrl && supabaseAnonKey) supabase = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });

function formatClock(date: string) { return new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function countdown(target: string | null) {
  if (!target) return 'Waiting to be read';
  const seconds = Math.max(0, Math.ceil((new Date(target).getTime() - Date.now()) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left`;
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [session, setSession] = useState<SessionState | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [text, setText] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [dark, setDark] = useState(true);
  const [online, setOnline] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const configReady = Boolean(supabase);

  const peerEmail = useMemo(() => allowedEmails.find((address) => address.toLowerCase() !== user?.email?.toLowerCase()) ?? 'your person', [user]);

  const refreshSession = useCallback(async () => {
    if (!supabase || !user) return;
    const { data, error } = await supabase.from('shared_session').select('id,active,ended_at').eq('id', 1).maybeSingle();
    if (!error && data) setSession(data as SessionState);
  }, [user]);

  const heartbeat = useCallback(async () => {
    if (!supabase || !user) return;
    const { error } = await supabase.rpc('begin_shared_session');
    if (error) { setStatus(error.message); return; }
    await refreshSession();
  }, [user, refreshSession]);

  const loadMessages = useCallback(async () => {
    if (!supabase || !user) return;
    const { data, error } = await supabase.from('messages').select('*').order('created_at', { ascending: true });
    if (error) { setStatus(error.message); return; }
    const rows = (data ?? []) as ChatMessage[];
    setMessages(rows);
    for (const message of rows) {
      if (message.recipient_id === user.id && !message.read_at) {
        await supabase.rpc('mark_message_read', { message_id: message.id });
      }
    }
  }, [user]);

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    supabase.auth.getSession().then(({ data }) => { if (alive) setUser(data.session?.user ?? null); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, authSession) => setUser(authSession?.user ?? null));
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!supabase || !user) { setMessages([]); setSession(null); return; }
    let mounted = true;
    void heartbeat();
    void loadMessages();
    const channel = supabase.channel('you-me-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, () => { void loadMessages(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_session' }, (event) => {
        const next = event.new as SessionState;
        if (next && typeof next.active === 'boolean') {
          setSession(next);
          if (!next.active) {
            setMessages([]);
            setStatus('Your shared session has ended. The conversation was cleared.');
            void supabase?.auth.signOut();
          }
        }
      }).subscribe((state) => setOnline(state === 'SUBSCRIBED'));
    const heartbeatTimer = window.setInterval(() => { void heartbeat(); void loadMessages(); }, 20000);
    const paintTimer = window.setInterval(() => setMessages((items) => [...items]), 1000);
    return () => { mounted = false; window.clearInterval(heartbeatTimer); window.clearInterval(paintTimer); void supabase?.removeChannel(channel); setOnline(false); };
  }, [user, heartbeat, loadMessages]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length]);

  async function submitAuth(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    if (!allowedEmails.includes(email.trim().toLowerCase())) { setStatus('This email is not on the two-person guest list.'); return; }
    setBusy(true); setStatus('');
    try {
      if (authMode === 'signup') {
        const { error } = await supabase.auth.signUp({ email: email.trim().toLowerCase(), password });
        if (error) throw error;
        setStatus('Check your email to confirm the account, then sign in.');
        setAuthMode('login');
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
        if (error) throw error;
        setStatus('Signed in. Waiting for both people to open the chat…');
      }
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not authenticate.'); }
    finally { setBusy(false); }
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !text.trim() || busy) return;
    setBusy(true); setStatus('');
    const { error } = await supabase.rpc('send_message', { message_body: text.trim() });
    if (error) setStatus(error.message);
    else setText('');
    setBusy(false);
    void loadMessages();
  }

  async function endSession() {
    if (!supabase || !window.confirm('End the shared session for both people and permanently delete every message?')) return;
    setBusy(true);
    const { error } = await supabase.rpc('end_shared_session');
    if (error) setStatus(error.message);
    else { setMessages([]); setStatus('Session ended and messages deleted for both people.'); }
    await supabase.auth.signOut();
    setBusy(false);
  }

  const visibleMessages = user ? messages.filter((message) => {
    const expires = message.sender_id === user.id ? message.sender_expires_at : message.receiver_expires_at;
    return expires ? new Date(expires).getTime() > Date.now() : message.sender_id !== user.id;
  }) : [];

  return <main className={dark ? 'app-shell dark' : 'app-shell light'}>
    <div className="ambient ambient-one"/><div className="ambient ambient-two"/>
    <header className="topbar">
      <a className="brand" href="#home" aria-label="YOU&ME home"><span className="brand-mark"><Heart size={18} fill="currentColor"/></span><span>YOU<span className="brand-amp">&</span>ME</span><span className="brand-dot">.</span></a>
      <div className="topbar-right"><span className="privacy-pill"><LockKeyhole size={13}/> PRIVATE BY DESIGN</span><button className="icon-button theme-toggle" aria-label="Toggle color theme" onClick={() => setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button>{user && <button className="icon-button logout-button" title="Sign out" onClick={() => void endSession()}><LogOut size={17}/></button>}</div>
    </header>

    {!user ? <section className="landing" id="home">
      <div className="hero-copy"><div className="eyebrow"><span className="eyebrow-dot"/> A LITTLE SPACE, JUST FOR TWO</div><h1>Some things<br/>are <span>better</span><br/>between us.</h1><p className="hero-description">A quieter place for your favorite person. Messages fade away, but the moment is yours.</p><div className="hero-assurance"><span><Shield size={15}/> Only two invited accounts</span><span><Clock3 size={15}/> Messages have a lifetime</span></div><div className="hero-decoration"><div className="orbit orbit-a"/><div className="orbit orbit-b"/><div className="heart-glow"><Heart size={42} fill="currentColor"/></div><span className="spark spark-a">✦</span><span className="spark spark-b">✧</span></div></div>
      <div className="auth-card"><div className="card-icon"><MessageCircleHeart size={21}/></div><div className="card-kicker">YOUR PRIVATE CORNER</div><h2>{authMode === 'login' ? 'Welcome back' : 'Create your account'}</h2><p className="card-subtitle">{authMode === 'login' ? 'Sign in to pick up where you left off.' : 'Use one of the two invited email addresses.'}</p>
        <form onSubmit={submitAuth} className="auth-form"><label htmlFor="email">EMAIL ADDRESS</label><div className="input-wrap"><Mail size={17}/><input id="email" type="email" placeholder="you@example.com" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)}/></div><label htmlFor="password">PASSWORD</label><div className="input-wrap"><LockKeyhole size={17}/><input id="password" type="password" placeholder="At least 8 characters" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)}/></div><button className="primary-button auth-submit" disabled={busy || !configReady}>{busy ? 'One moment…' : authMode === 'login' ? 'Enter your space' : 'Create private account'}<ArrowUpRight size={17}/></button></form>
        <p className="switch-auth">{authMode === 'login' ? 'New here?' : 'Already have an account?'} <button onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setStatus(''); }}>{authMode === 'login' ? 'Create account' : 'Sign in'}</button></p>
        {!configReady && <p className="config-warning">Connect your Supabase project using the setup guide before signing in.</p>}
        {!!status && <p className="status-message" role="status">{status}</p>}
        <p className="invited-note"><span className="tiny-heart">♥</span> Invited: pencylon447@gmail.com · rehanv447@gmail.com</p>
      </div>
    </section> : <section className="chat-layout" id="home">
      <aside className="side-panel"><div className="side-heading"><div className="eyebrow">YOUR PRIVATE SPACE</div><h1>Just us<span>.</span></h1><p>Two people. One little corner of the internet.</p></div><div className="pair-card"><div className="pair-avatars"><div className="avatar avatar-you">{user.email?.slice(0,1).toUpperCase()}<span className="presence-dot"/></div><div className="avatar avatar-partner">♥<span className="presence-dot muted-dot"/></div><div className="pair-heart">♡</div></div><div className="pair-label">YOU <span>+</span> YOUR PERSON</div><div className="pair-emails">{user.email}<br/>{peerEmail}</div><div className="connection"><span className={`connection-dot ${online ? 'is-online' : ''}`}/>{online ? 'Secure connection' : 'Connecting…'}</div></div><div className="expiration-note"><Clock3 size={16}/><div><strong>Messages don't linger</strong><p>Your copy fades after 60 seconds. Once read, theirs fades after 2 minutes.</p></div></div><div className="side-foot"><LockKeyhole size={14}/> ONLY YOUR INVITED ACCOUNTS CAN ENTER</div></aside>
      <div className="chat-panel"><div className="chat-header"><div className="chat-header-person"><div className="mini-avatar">♥</div><div><strong>{peerEmail.split('@')[0]}</strong><span><span className={`status-dot ${session?.active ? 'is-online' : ''}`}/>{session?.active ? 'Your shared space is open' : 'Waiting for both of you'}</span></div></div><div className="chat-header-actions"><span className="encrypted-label"><Shield size={14}/> PRIVATE</span><button className="icon-button danger-icon" title="End session and delete all messages" onClick={() => void endSession()}><Trash2 size={16}/></button></div></div>
        <div className="messages-area">
          <div className="day-divider"><span/>TODAY<span/></div>
          {visibleMessages.length === 0 ? <div className="empty-state"><div className="empty-art"><Heart size={24} fill="currentColor"/><Sparkles className="empty-spark" size={17}/></div><h3>{session?.active ? 'A fresh little beginning' : 'Waiting for your person'}</h3><p>{session?.active ? 'Send the first message. It will be here just long enough.' : 'Both invited people need to sign in before a new chat session begins.'}</p></div> : visibleMessages.map((message) => {
            const mine = message.sender_id === user.id;
            const expiration = mine ? message.sender_expires_at : message.receiver_expires_at;
            return <article className={`message-row ${mine ? 'mine' : 'theirs'}`} key={message.id}><div className={`message-bubble ${mine ? 'mine-bubble' : ''}`}><p>{message.body}</p><div className="message-meta"><span>{formatClock(message.created_at)}</span><span className="message-countdown"><Clock3 size={11}/>{countdown(expiration)}</span>{mine && (message.read_at ? <CheckCheck size={14} className="read-check"/> : <Check size={14}/>)}</div></div></article>;
          })}<div ref={endRef}/>
        </div>
        <form className="composer" onSubmit={sendMessage}><div className="composer-inner"><input aria-label="Write a message" placeholder={session?.active ? 'Write something just for them…' : 'Waiting for both people to join…'} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} disabled={!session?.active}/><span className="composer-lock"><LockKeyhole size={14}/></span><button className="send-button" aria-label="Send message" disabled={!text.trim() || !session?.active || busy}><ArrowDown size={17}/></button></div><div className="composer-caption"><span><span className="online-dot"/> PRIVATE SESSION</span><span>Messages are automatically removed</span></div></form>
        {status && <p className="chat-status" role="status">{status}</p>}
      </div>
    </section>}
    <footer className="site-footer"><span>Made for two <Heart size={12} fill="currentColor"/></span><span>Private moments. No digital traces.*</span></footer>
    <p className="privacy-disclaimer">*Screenshots, copied text, device notifications, or external backups can preserve information outside this website's control.</p>
  </main>;
}
