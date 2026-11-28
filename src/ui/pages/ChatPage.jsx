import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from '../utils/i18n';
import { getAvatarUrl } from '../utils/pathUtils';
import { GlassPanel, DvButton, DvIconButton, DvSearchInput } from '../components/dv';

const AUTH_SERVER = 'https://mcauth.diverlin.ru';

async function apiRequest(method, path, body, token) {
  const res = await fetch(`${AUTH_SERVER}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

function Avatar({ user, size = 34 }) {
  const rawSrc = user?.avatar_url || null;
  const src = rawSrc ? getAvatarUrl(rawSrc) : null;
  const initials = (user?.username || '?').slice(0, 2).toUpperCase();
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 'var(--dv-radius-md)',
        background: 'var(--dl-glass-elevated)',
        border: '1px solid var(--dl-border-strong)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        overflow: 'hidden',
        fontSize: Math.round(size * 0.34),
        fontWeight: 700,
        color: 'var(--dv-text-primary)',
      }}
    >
      {src ? <img src={src} alt={user.username || 'User'} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initials}
    </div>
  );
}

function formatTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('ru', { day: 'numeric', month: 'short' });
}

export default function ChatPage({ profile }) {
  const { lang } = useTranslation();
  const isRu = lang === 'ru';

  const [token, setToken] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sendingMsg, setSendingMsg] = useState(false);

  const [rightView, setRightView] = useState('chat'); // 'chat' | 'new-chat' | 'create-group' | 'group-members'
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [allUsers, setAllUsers] = useState([]);
  const [searchUser, setSearchUser] = useState('');
  const [groupName, setGroupName] = useState('');
  const [selectedGroupUsers, setSelectedGroupUsers] = useState([]);

  const [groupMembers, setGroupMembers] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);

  const messagesEndRef = useRef(null);
  const sseRef = useRef(null);

  const activeConv = conversations.find(c => c.id === activeConvId);

  useEffect(() => {
    if (window.electronAPI?.getWebToken) {
      window.electronAPI.getWebToken().then(t => setToken(t || ''));
    }
  }, []);

  const loadConversations = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest('GET', '/api/chat/conversations', null, token);
      setConversations(Array.isArray(data) ? data : []);
    } catch (e) { console.error('Chat load error:', e); }
    setLoading(false);
  }, [token]);

  useEffect(() => { if (token) loadConversations(); }, [token, loadConversations]);

  useEffect(() => {
    if (!token) return;
    apiRequest('GET', '/api/chat/users', null, token)
      .then(u => setAllUsers(Array.isArray(u) ? u : []))
      .catch(() => {
        if (window.electronAPI?.getUsers) {
          window.electronAPI.getUsers().then(users => setAllUsers(Array.isArray(users) ? users : []));
        }
      });
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const url = `${AUTH_SERVER}/api/chat/events?token=${encodeURIComponent(token)}`;
    const es = new EventSource(url);
    sseRef.current = es;
    es.onmessage = (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (payload.type === 'new_message') {
          const msg = payload.message;
          if (msg.conversation_id === activeConvId) {
            setMessages(prev => [...prev, msg]);
            setTimeout(scrollToBottom, 50);
          }
          setConversations(prev => prev.map(c =>
            c.id === msg.conversation_id
              ? { ...c, last_message: msg.content, last_message_at: msg.sent_at }
              : c
          ));
        }
      } catch (_) {}
    };
    return () => es.close();
  }, [token, activeConvId]);

  useEffect(() => {
    setConfirmDelete(false);
    if (!activeConvId || !token) return;
    apiRequest('GET', `/api/chat/messages/${activeConvId}`, null, token)
      .then(data => {
        setMessages(Array.isArray(data) ? data : []);
        setTimeout(scrollToBottom, 50);
      })
      .catch(() => {});
  }, [activeConvId, token]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const sendMessage = async () => {
    if (!inputText.trim() || !activeConvId || sendingMsg) return;
    setSendingMsg(true);
    const content = inputText.trim();
    setInputText('');
    try {
      const msg = await apiRequest('POST', '/api/chat/messages', { conversation_id: activeConvId, content }, token);
      setMessages(prev => prev.find(m => m.id === msg.id) ? prev : [...prev, msg]);
      setTimeout(scrollToBottom, 50);
    } catch (e) { setInputText(content); }
    setSendingMsg(false);
  };

  const startDirectChat = async (userId) => {
    try {
      const res = await apiRequest('POST', '/api/chat/conversations/direct', { user_id: userId }, token);
      setSearchUser('');
      await loadConversations();
      setActiveConvId(res.id);
      setRightView('chat');
    } catch (_) {}
  };

  const createGroup = async () => {
    if (!groupName.trim() || selectedGroupUsers.length === 0) return;
    try {
      const res = await apiRequest('POST', '/api/chat/conversations/group', {
        name: groupName,
        member_ids: selectedGroupUsers,
      }, token);
      setGroupName('');
      setSelectedGroupUsers([]);
      await loadConversations();
      setActiveConvId(res.id);
      setRightView('chat');
    } catch (_) {}
  };

  const handleDeleteConversation = async () => {
    if (!activeConvId || !token) return;
    try {
      await apiRequest('DELETE', `/api/chat/conversations/${activeConvId}`, null, token);
      setActiveConvId(null);
      setMessages([]);
      setRightView('chat');
      setConfirmDelete(false);
      await loadConversations();
    } catch (e) { console.error('Delete chat error:', e); }
  };

  const loadGroupMembers = async () => {
    if (!activeConvId || !token) return;
    setRightView('group-members');
    setMembersLoading(true);
    try {
      const data = await apiRequest('GET', `/api/chat/conversations/${activeConvId}/members`, null, token);
      setGroupMembers(Array.isArray(data) ? data : []);
    } catch (e) { console.error('Members load error:', e); }
    setMembersLoading(false);
  };

  const handleKickMember = async (userId) => {
    if (!activeConvId || !token) return;
    try {
      await apiRequest('DELETE', `/api/chat/conversations/${activeConvId}/members/${userId}`, null, token);
      setGroupMembers(prev => prev.filter(m => m.id !== userId));
    } catch (e) { console.error('Kick member error:', e); }
  };

  const filteredUsers = (Array.isArray(allUsers) ? allUsers : []).filter(u =>
    u.id !== profile?.id &&
    u.username?.toLowerCase().includes(searchUser.toLowerCase())
  );

  const convTitle = (conv) => {
    if (!conv) return '';
    if (conv.type === 'direct') return conv.other?.username || '?';
    return conv.name || (isRu ? 'Группа' : 'Group');
  };

  return (
    <div style={{ height: '100%', minHeight: 0, width: '100%' }} className="tab-enter dl-chat-grid">
      {/* Левая колонка: список диалогов */}
      <GlassPanel variant="glass" padding="14px" style={{ display: 'flex', flexDirection: 'column', gap: '12px', minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 className="dl-display" style={{ fontSize: '18px', margin: 0, color: 'var(--dv-text-primary)' }}>
            {isRu ? 'Чат' : 'Chat'}
          </h2>
          <div style={{ display: 'flex', gap: '6px' }}>
            <DvIconButton icon="fa-plus" label={isRu ? 'Новое сообщение' : 'New Message'} variant="secondary" active={rightView === 'new-chat'} size={30} onClick={() => setRightView('new-chat')} />
            <DvIconButton icon="fa-users" label={isRu ? 'Создать группу' : 'Create Group'} variant="secondary" active={rightView === 'create-group'} size={30} onClick={() => setRightView('create-group')} />
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--dv-text-muted)', padding: '16px 4px', fontSize: '12.5px' }}>
              <i className="fa-solid fa-circle-notch fa-spin" />
              <span>{isRu ? 'Загрузка...' : 'Loading...'}</span>
            </div>
          ) : conversations.length === 0 ? (
            <div style={{ color: 'var(--dv-text-muted)', fontSize: '12.5px', textAlign: 'center', padding: '24px 8px' }}>
              {isRu ? 'Нет диалогов. Нажмите + чтобы начать.' : 'No conversations. Click + to start.'}
            </div>
          ) : conversations.map(conv => {
            const isActive = activeConvId === conv.id && rightView === 'chat';
            return (
              <button
                key={conv.id}
                type="button"
                onClick={() => { setActiveConvId(conv.id); setRightView('chat'); }}
                style={{
                  width: '100%',
                  background: isActive ? 'var(--dl-accent-soft)' : 'transparent',
                  border: isActive ? '1px solid var(--dl-accent-border)' : '1px solid transparent',
                  borderRadius: 'var(--dv-radius-md)',
                  padding: '9px 10px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                }}
              >
                {conv.type === 'direct' ? (
                  <Avatar user={conv.other} size={34} />
                ) : (
                  <div style={{ width: 34, height: 34, borderRadius: 'var(--dv-radius-md)', background: 'var(--dl-glass-elevated)', border: '1px solid var(--dl-border-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: 'var(--dv-text-primary)', fontSize: '13px' }}>
                    <i className="fa-solid fa-users" />
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: 'var(--dv-text-primary)', fontSize: '13px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {convTitle(conv)}
                  </div>
                  {conv.last_message && (
                    <div style={{ color: 'var(--dv-text-muted)', fontSize: '11.5px', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {conv.last_message}
                    </div>
                  )}
                </div>
                {conv.last_message_at && (
                  <span className="dl-mono" style={{ color: 'var(--dv-text-muted)', fontSize: '10.5px', flexShrink: 0 }}>
                    {formatTime(conv.last_message_at)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </GlassPanel>

      {/* Правая колонка: диалог или встроенные экраны создания */}
      <GlassPanel variant="glass" padding="16px" style={{ display: 'flex', flexDirection: 'column', gap: '12px', minHeight: 0, minWidth: 0 }}>
        {rightView === 'new-chat' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '10px', borderBottom: '1px solid var(--dl-border)' }}>
              <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                {isRu ? 'Новый личный диалог' : 'Start Direct Chat'}
              </span>
              <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={() => setRightView('chat')}>
                {isRu ? 'Назад' : 'Back'}
              </DvButton>
            </div>
            <DvSearchInput value={searchUser} onChange={setSearchUser} placeholder={isRu ? 'Поиск игрока...' : 'Search user...'} width="100%" />
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
              {filteredUsers.map(u => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => startDirectChat(u.id)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '9px 8px',
                    background: 'transparent',
                    border: 'none',
                    borderBottom: '1px solid var(--dl-border)',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <Avatar user={u} size={34} />
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>{u.username}</div>
                    <div style={{ fontSize: '11px', color: u.current_activity === 'offline' ? 'var(--dv-text-muted)' : 'var(--dv-success)' }}>
                      {u.current_activity === 'offline' ? (isRu ? 'Офлайн' : 'Offline') : (isRu ? 'В сети' : 'Online')}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </>
        )}

        {rightView === 'create-group' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '10px', borderBottom: '1px solid var(--dl-border)' }}>
              <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                {isRu ? 'Новая группа' : 'Create Group'}
              </span>
              <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={() => setRightView('chat')}>
                {isRu ? 'Назад' : 'Back'}
              </DvButton>
            </div>
            <input value={groupName} onChange={e => setGroupName(e.target.value)} placeholder={isRu ? 'Название группы...' : 'Group name...'} />
            <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
              {isRu ? 'Участники:' : 'Select members:'}
            </div>
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {(Array.isArray(allUsers) ? allUsers : []).filter(u => u.id !== profile?.id).map(u => {
                const selected = selectedGroupUsers.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setSelectedGroupUsers(prev => selected ? prev.filter(id => id !== u.id) : [...prev, u.id])}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 10px',
                      borderRadius: 'var(--dv-radius-md)',
                      background: selected ? 'var(--dl-accent-soft)' : 'transparent',
                      border: selected ? '1px solid var(--dl-accent-border)' : '1px solid transparent',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <Avatar user={u} size={32} />
                      <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>{u.username}</span>
                    </div>
                    {selected && <i className="fa-solid fa-check" style={{ color: 'var(--dl-accent)', fontSize: '13px' }} />}
                  </button>
                );
              })}
            </div>
            <DvButton variant="primary" full disabled={!groupName.trim() || selectedGroupUsers.length === 0} onClick={createGroup}>
              {isRu ? 'Создать группу' : 'Create Group'}
            </DvButton>
          </>
        )}

        {rightView === 'group-members' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '10px', borderBottom: '1px solid var(--dl-border)' }}>
              <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                {isRu ? 'Участники' : 'Members'}: {convTitle(activeConv)}
              </span>
              <DvButton variant="ghost" size="sm" icon="fa-arrow-left" onClick={() => setRightView('chat')}>
                {isRu ? 'К чату' : 'Back to chat'}
              </DvButton>
            </div>
            {membersLoading ? (
              <div style={{ color: 'var(--dv-text-muted)', fontSize: '13px' }}>{isRu ? 'Загрузка...' : 'Loading...'}</div>
            ) : (
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                {groupMembers.map(member => {
                  const isCreator = activeConv?.created_by === member.id;
                  const canKick = (activeConv?.created_by === profile?.id) && (member.id !== profile?.id);
                  return (
                    <div key={member.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 6px', borderBottom: '1px solid var(--dl-border)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Avatar user={member} size={34} />
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                            {member.username} {isCreator && <span style={{ color: 'var(--dv-warning)', fontSize: '11px' }}>({isRu ? 'Создатель' : 'Creator'})</span>}
                          </div>
                          <div style={{ fontSize: '11px', color: member.current_activity === 'offline' ? 'var(--dv-text-muted)' : 'var(--dv-success)' }}>
                            {member.current_activity === 'offline' ? (isRu ? 'Офлайн' : 'Offline') : (isRu ? 'В сети' : 'Online')}
                          </div>
                        </div>
                      </div>
                      {canKick && (
                        <DvButton variant="danger" size="sm" onClick={() => handleKickMember(member.id)}>
                          {isRu ? 'Исключить' : 'Kick'}
                        </DvButton>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {rightView === 'chat' && (
          activeConv ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '10px', borderBottom: '1px solid var(--dl-border)', flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  {activeConv.type === 'direct' ? (
                    <Avatar user={activeConv.other} size={36} />
                  ) : (
                    <div style={{ width: 36, height: 36, borderRadius: 'var(--dv-radius-md)', background: 'var(--dl-glass-elevated)', border: '1px solid var(--dl-border-strong)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--dv-text-primary)', fontSize: '14px' }}>
                      <i className="fa-solid fa-users" />
                    </div>
                  )}
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>{convTitle(activeConv)}</div>
                    <div style={{ fontSize: '11.5px', color: activeConv.type === 'group' ? 'var(--dv-text-muted)' : (activeConv.other?.current_activity === 'offline' ? 'var(--dv-text-muted)' : 'var(--dv-success)') }}>
                      {activeConv.type === 'group'
                        ? (isRu ? 'Групповой чат' : 'Group chat')
                        : (activeConv.other?.current_activity === 'offline' ? (isRu ? 'Офлайн' : 'Offline') : (isRu ? 'В сети' : 'Online'))}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {activeConv.type === 'group' && (
                    <DvButton variant="secondary" size="sm" icon="fa-users" onClick={loadGroupMembers}>
                      {isRu ? 'Участники' : 'Members'}
                    </DvButton>
                  )}
                  {confirmDelete ? (
                    <>
                      <DvButton variant="danger" size="sm" onClick={handleDeleteConversation}>
                        {isRu ? 'Подтвердить' : 'Confirm'}
                      </DvButton>
                      <DvButton variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                        {isRu ? 'Отмена' : 'Cancel'}
                      </DvButton>
                    </>
                  ) : (
                    <DvIconButton icon="fa-trash-can" label={isRu ? 'Удалить чат' : 'Delete Chat'} danger size={32} onClick={() => setConfirmDelete(true)} />
                  )}
                </div>
              </div>

              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '4px' }}>
                {messages.map(msg => {
                  const isMe = msg.sender_id === profile?.id;
                  return (
                    <div key={msg.id} style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start', gap: '8px', alignItems: 'flex-end' }}>
                      {!isMe && <Avatar user={{ username: msg.sender_name, avatar_url: msg.avatar_url }} size={28} />}
                      <div
                        style={{
                          maxWidth: '70%',
                          background: isMe ? 'var(--dl-accent)' : 'var(--dl-glass-elevated)',
                          color: isMe ? 'var(--dl-accent-fg)' : 'var(--dv-text-primary)',
                          border: isMe ? 'none' : '1px solid var(--dl-border)',
                          borderRadius: 'var(--dv-radius-lg)',
                          padding: '9px 12px',
                        }}
                      >
                        {!isMe && (
                          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--dv-text-secondary)', marginBottom: '2px' }}>
                            {msg.sender_name}
                          </div>
                        )}
                        <div style={{ fontSize: '13px', lineHeight: 1.45, wordBreak: 'break-word' }}>{msg.content}</div>
                        <div className="dl-mono" style={{ fontSize: '10px', opacity: 0.7, marginTop: '4px', textAlign: isMe ? 'right' : 'left' }}>
                          {formatTime(msg.sent_at)}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
                <input
                  value={inputText}
                  onChange={e => setInputText(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendMessage()}
                  placeholder={isRu ? 'Написать сообщение...' : 'Type a message...'}
                  style={{ flex: 1 }}
                />
                <DvButton variant="primary" icon="fa-paper-plane" disabled={!inputText.trim() || sendingMsg} onClick={sendMessage}>
                  {isRu ? 'Отправить' : 'Send'}
                </DvButton>
              </div>
            </>
          ) : (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '10px', color: 'var(--dv-text-muted)' }}>
              <i className="fa-regular fa-comment-dots" style={{ fontSize: '26px' }} />
              <span style={{ fontSize: '13px' }}>
                {isRu ? 'Выберите диалог или начните новый' : 'Select a conversation or start a new one'}
              </span>
            </div>
          )
        )}
      </GlassPanel>
    </div>
  );
}
