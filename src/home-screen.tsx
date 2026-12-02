import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { GAME_MODE_CONTENT, GAME_MODES, roomRuleSummary } from './game-content.ts';
import { MODE_SYMBOLS, WelcomeIntro } from './game-ui.tsx';
import type { GameSettings, PublicRoom } from './game-types.ts';

type RoomMode = 'create' | 'join';
type ConnectionState = 'loading' | 'ready' | 'error';

type HomeScreenProps = {
  mode: RoomMode;
  onModeChange: (mode: RoomMode) => void;
  name: string;
  onNameChange: (name: string) => void;
  invalidNicknameMessage: string;
  settings: GameSettings;
  settingFields: ReactNode;
  onOpenModes: (button: HTMLButtonElement) => void;
  onOpenRules: (button: HTMLButtonElement) => void;
  modesOpen: boolean;
  rulesOpen: boolean;
  rooms: PublicRoom[];
  roomsLoading: boolean;
  roomsError: string;
  status: ConnectionState;
  working: boolean;
  error: string;
  onJoin: (roomId?: string) => void;
};

/** Only render the rows that fit; every other room stays reachable through pagination. */
function RoomDirectory({ rooms, loading, error, status, disabled, onJoin, onCreate }: {
  rooms: PublicRoom[];
  loading: boolean;
  error: string;
  status: ConnectionState;
  disabled: boolean;
  onJoin: (roomId: string) => void;
  onCreate: () => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [pageSize, setPageSize] = useState(1);
  // Keep a room position, not a page number: temporary keyboard layouts change
  // the number of rows, but must not permanently move the player to another page.
  const [firstRoomIndex, setFirstRoomIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rooms.length / pageSize));
  const visiblePage = Math.min(Math.floor(firstRoomIndex / pageSize), pageCount - 1);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const measure = () => {
      if (viewport.clientHeight === 0) return;
      const rowHeight = Number.parseFloat(getComputedStyle(viewport).getPropertyValue('--home-room-row-height')) || 76;
      const rows = Math.max(1, Math.min(4, Math.floor((viewport.clientHeight + 8) / (rowHeight + 8))));
      setPageSize(previous => previous === rows ? previous : rows);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  useLayoutEffect(() => {
    setFirstRoomIndex(previous => Math.min(previous, Math.max(0, rooms.length - 1)));
  }, [rooms.length]);

  const visibleRooms = rooms.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize);
  return <div className="home-directory">
    <div className="public-room-heading">
      <strong>ห้องที่รอเพื่อน <span className="room-count">{rooms.length}</span></strong>
      <span>เลือกห้องแล้วเข้าร่วม</span>
    </div>
    <div className="home-room-viewport" ref={viewportRef}>
      {status === 'error' ? <div className="empty-rooms home-empty"><strong>กำลังรอการเชื่อมต่อ</strong></div> :
        loading ? <div className="empty-rooms home-empty" role="status"><strong>กำลังค้นหาห้อง…</strong><p>รอสักครู่ เดี๋ยวก็ได้สนุกด้วยกัน</p></div> :
        !rooms.length ? <div className="empty-rooms home-empty">
          <strong>{error ? 'ยังโหลดห้องไม่ได้' : 'เปิดห้องแรกกันไหม?'}</strong>
          <p role={error ? 'status' : undefined}>{error ? 'กำลังลองเชื่อมต่อใหม่ให้อัตโนมัติ' : 'สร้างห้อง แล้วให้เพื่อนเลือกเข้ามาได้เลย'}</p>
          <button type="button" className="secondary-btn" onClick={onCreate}>สร้างห้องใหม่ <span aria-hidden="true">→</span></button>
        </div> : <div className="public-room-list home-room-list" aria-label="ห้องที่เข้าร่วมได้">
          {visibleRooms.map(room => <div className="public-room-card" key={room.roomId}>
            <span className="room-avatar" aria-hidden="true">{room.hostName.charAt(0)}</span>
            <div className="public-room-description">
              <strong title={`ห้องของ ${room.hostName}`}>ห้องของ {room.hostName}</strong>
              <div className="room-tags"><span>{GAME_MODE_CONTENT[room.settings.mode || 'letter'].label}</span><span>{room.playerCount}/8 คน</span></div>
              <small>{roomRuleSummary(room.settings)}</small>
            </div>
            <button type="button" className="public-room-join" aria-label={`เข้าร่วมห้องของ ${room.hostName}`}
              disabled={disabled} onClick={() => onJoin(room.roomId)}>เข้าร่วม <span aria-hidden="true">→</span></button>
          </div>)}
        </div>}
    </div>
    {rooms.length > 0 && status !== 'error' ? <div className="home-room-pagination">
      <button type="button" aria-label="ห้องก่อนหน้า" disabled={visiblePage === 0} onClick={() => setFirstRoomIndex((visiblePage - 1) * pageSize)}><span aria-hidden="true">←</span></button>
      <span aria-live="polite" aria-atomic="true">{error ? 'กำลังเชื่อมต่อใหม่ · ' : ''}หน้า {visiblePage + 1} / {pageCount} · {rooms.length} ห้อง</span>
      <button type="button" aria-label="ห้องถัดไป" disabled={visiblePage === pageCount - 1} onClick={() => setFirstRoomIndex((visiblePage + 1) * pageSize)}><span aria-hidden="true">→</span></button>
    </div> : null}
  </div>;
}

export function HomeScreen({ mode, onModeChange, name, onNameChange, invalidNicknameMessage,
  settings, settingFields, onOpenModes, onOpenRules, modesOpen, rulesOpen, rooms, roomsLoading,
  roomsError, status, working, error, onJoin }: HomeScreenProps) {
  const nicknameRef = useRef<HTMLInputElement>(null);
  const selectedMode = settings.mode || 'letter';
  const content = GAME_MODE_CONTENT[selectedMode];
  const disabled = working || status !== 'ready' || Boolean(invalidNicknameMessage);
  // Infrastructure errors can contain entire responses. Keep the player's action clear.
  const errorMessage = error.length > 120 ? 'ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง' : error;
  const nicknameMessage = invalidNicknameMessage || (!name.trim() ? errorMessage : '');
  return <div className="home-layout">
    <WelcomeIntro />
    <section className="join-card home-card" aria-labelledby="room-title" data-home-mode={mode}>
      <header className="home-card-heading"><h2 id="room-title">เข้าวงสนุกกัน</h2><span>2–8 คน · {GAME_MODES.length} โหมด</span></header>
      <div className="room-mode-switch" role="group" aria-label="เลือกวิธีเล่น">
        <button type="button" className={mode === 'create' ? 'room-mode active' : 'room-mode'} aria-pressed={mode === 'create'} onClick={() => onModeChange('create')}>สร้างห้อง</button>
        <button type="button" className={mode === 'join' ? 'room-mode active' : 'room-mode'} aria-pressed={mode === 'join'} onClick={() => onModeChange('join')}>เข้าร่วมห้อง</button>
      </div>
      <div className="home-body">
        <div className="home-identity">
          <div className="nickname-heading"><label htmlFor="nickname">ชื่อเล่นของคุณ</label><small>ไม่เกิน 18 ตัวอักษร</small></div>
          <div className="home-name-row">
            <input ref={nicknameRef} id="nickname" maxLength={18} autoComplete="nickname" enterKeyHint="done"
              aria-invalid={Boolean(nicknameMessage)} aria-describedby="nickname-validation" value={name}
              onChange={event => onNameChange(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }}
              placeholder="ใส่ชื่อเล่นของคุณ" />
            <button type="button" className="home-name-done" onClick={() => nicknameRef.current?.blur()}>เรียบร้อย</button>
          </div>
          <p id="nickname-validation" className="nickname-validation-slot" role={nicknameMessage ? 'alert' : undefined}>{nicknameMessage}</p>
        </div>
        <div className="home-content">
          {mode === 'create' ? <>
            <div className="home-config">
              <div className="home-mode-field">
                <span className="home-section-label">วันนี้เล่นโหมดไหนดี?</span>
                <button type="button" className="home-mode-trigger" disabled={working}
                  aria-label={`เลือกโหมดเกม ปัจจุบัน ${content.label}`} aria-haspopup="dialog" aria-expanded={modesOpen}
                  onClick={event => onOpenModes(event.currentTarget)}>
                  <span className={`mode-symbol mode-symbol-${selectedMode}`} aria-hidden="true">{MODE_SYMBOLS[selectedMode]}</span>
                  <span className="home-mode-copy"><strong>{content.label}</strong><small>{content.tagline}</small></span>
                  <span className="settings-chevron" aria-hidden="true">⌄</span>
                </button>
              </div>
              <button type="button" className="home-settings-shortcut" disabled={working} aria-haspopup="dialog" aria-expanded={rulesOpen}
                onClick={event => onOpenRules(event.currentTarget)}>กติกา</button>
            </div>
            <div className="settings-grid home-settings">{settingFields}</div>
            <p className="home-mode-note">{content.description}<br />ดูภาพวิธีเล่นด้วยกันในห้องก่อนเริ่ม</p>
          </> : <RoomDirectory rooms={rooms} loading={roomsLoading} error={roomsError} status={status}
            disabled={disabled} onJoin={onJoin} onCreate={() => onModeChange('create')} />}
        </div>
      </div>
      <footer className="home-card-actions">
        {errorMessage && errorMessage !== nicknameMessage ? <p className="home-error" role="alert">{errorMessage}</p> : null}
        {mode === 'create' ? <button type="button" className="primary-btn" disabled={disabled} onClick={() => onJoin()}>
          {working ? 'กำลังเปิดห้อง...' : 'สร้างห้อง แล้วชวนเพื่อน'} <span aria-hidden="true">→</span>
        </button> : null}
        {working && mode === 'join' ? <p className="home-connection" role="status">กำลังเข้าห้อง…</p> : null}
        {status === 'loading' && mode === 'create' ? <p className="home-connection" role="status">กำลังเชื่อมต่อเกม…</p> : null}
        {status === 'error' ? <div className="home-connection" role="alert"><p>ยังเชื่อมต่อเกมไม่ได้</p>
          <button type="button" className="secondary-btn" onClick={() => window.location.reload()}>ลองเชื่อมต่อใหม่</button>
        </div> : null}
      </footer>
    </section>
  </div>;
}
