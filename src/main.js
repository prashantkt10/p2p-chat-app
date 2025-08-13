// p2pt loaded via UMD script in index.html exposes global P2PT

// Base WebSocket trackers known to work in browsers
const TRACKERS = [
    'wss://tracker.openwebtorrent.com',
    'wss://tracker.btorrent.xyz',
    'wss://tracker.fastcast.nz',
    'wss://tracker.webtorrent.dev',
    'wss://tracker.novage.com.ua:443/',
    'wss://tracker.sloppyta.co:443/'
]

// Live list maintained by community (WebSocket trackers only)
const REMOTE_WS_TRACKERS_TXT = 'https://raw.githubusercontent.com/ngosang/trackerslist/master/trackers_all_ws.txt'

const DEFAULT_RTC_CONFIG = {
    iceServers: [
        { urls: ['stun:stun.l.google.com:19302', 'stun:global.stun.twilio.com:3478'] }
    ]
}

const $ = (sel) => document.querySelector(sel)
const els = {
    trackerStatus: $('#trackerStatus'),
    peerCount: $('#peerCount'),
    roomInput: $('#roomInput'),
    nameInput: $('#nameInput'),
    joinBtn: $('#joinBtn'),
    leaveBtn: $('#leaveBtn'),
    copyInviteBtn: $('#copyInviteBtn'),
    requestPeersBtn: $('#requestPeersBtn'),
    messages: $('#messages'),
    messageInput: $('#messageInput'),
    sendBtn: $('#sendBtn')
}

let p2pt = null
let connectedPeers = new Map() // peerId -> peer
let trackerSet = new Set(TRACKERS)

function getInitialState() {
    const params = new URLSearchParams(window.location.search)
    const roomFromUrl = params.get('room')
    const storedRoom = localStorage.getItem('room')
    const storedName = localStorage.getItem('name')
    return {
        room: roomFromUrl || storedRoom || 'public-room',
        name: storedName || `guest-${(Math.random() * 1000).toFixed(0)}`
    }
}

function setUiForJoined(joined) {
    els.roomInput.disabled = joined
    els.joinBtn.disabled = joined
    els.leaveBtn.disabled = !joined
    els.sendBtn.disabled = !joined
    els.requestPeersBtn.disabled = !joined
}

function appendMessage({ from, text, ts, self = false }) {
    const li = document.createElement('li')
    const time = new Date(ts).toLocaleTimeString()
    li.className = self ? 'self' : 'remote'
    li.textContent = `[${time}] ${from}: ${text}`
    els.messages.appendChild(li)
    els.messages.scrollTop = els.messages.scrollHeight
}

function updatePeerCount() {
    els.peerCount.textContent = `Peers: ${connectedPeers.size}`
}

function updateTrackerStatus(stats) {
    if (!stats && p2pt && typeof p2pt.getTrackerStats === 'function') {
        stats = p2pt.getTrackerStats()
    }
    if (stats) {
        els.trackerStatus.textContent = `Trackers: ${stats.connected}/${stats.total}`
    }
}

function handlePeerConnect(peer) {
    connectedPeers.set(peer.id, peer)
    updatePeerCount()
    // Introduce self to the new peer
    const intro = { type: 'system', text: `${els.nameInput.value} joined`, ts: Date.now(), from: els.nameInput.value }
    p2pt.send(peer, intro).catch(() => { })
}

function handlePeerClose(peer) {
    connectedPeers.delete(peer.id)
    updatePeerCount()
}

function handleMsg(peer, msg) {
    try {
        if (typeof msg === 'string') msg = JSON.parse(msg)
    } catch (e) {
        // ignore
    }
    if (!msg || typeof msg !== 'object') return
    if (msg.type === 'chat') {
        appendMessage({ from: msg.from || peer.id.slice(0, 6), text: msg.text, ts: msg.ts })
    } else if (msg.type === 'system') {
        appendMessage({ from: msg.from || 'system', text: msg.text, ts: msg.ts })
    }
}

function joinRoom(room) {
    leaveRoom()
    connectedPeers = new Map()
    updatePeerCount()

    p2pt = new window.P2PT(Array.from(trackerSet), room)
    // Optional: tweak ICE config for better NAT traversal
    p2pt._rtcConfig = DEFAULT_RTC_CONFIG

    p2pt.on('peerconnect', handlePeerConnect)
    p2pt.on('peerclose', handlePeerClose)
    p2pt.on('msg', handleMsg)
    p2pt.on('trackerconnect', (_tracker, stats) => updateTrackerStatus(stats))
    p2pt.on('trackerwarning', (_err, stats) => updateTrackerStatus(stats))

    p2pt.start()

    // Fetch extra public WebSocket trackers and add them dynamically
    refreshTrackersFromRemote()

    setUiForJoined(true)
    updateTrackerStatus()
}

async function refreshTrackersFromRemote() {
    try {
        const res = await fetch(REMOTE_WS_TRACKERS_TXT, { cache: 'no-store' })
        if (!res.ok) return
        const text = await res.text()
        const lines = text.split(/\r?\n/)
        for (const line of lines) {
            const url = line.trim()
            if (!url || !url.startsWith('wss://')) continue
            if (!trackerSet.has(url)) {
                trackerSet.add(url)
                try { p2pt && p2pt.addTracker(url) } catch (_) { }
            }
        }
        updateTrackerStatus()
    } catch (_) { }
}

function leaveRoom() {
    if (p2pt) {
        try { p2pt.destroy() } catch (_) { }
    }
    p2pt = null
    connectedPeers.clear()
    setUiForJoined(false)
    updatePeerCount()
    updateTrackerStatus({ connected: 0, total: trackerSet.size })
}

function broadcastMessage(obj) {
    for (const peer of connectedPeers.values()) {
        p2pt.send(peer, obj).catch(() => { })
    }
}

function onSendClick() {
    const text = els.messageInput.value.trim()
    if (!text || !p2pt) return
    const msg = { type: 'chat', text, ts: Date.now(), from: els.nameInput.value }
    appendMessage({ from: msg.from, text: msg.text, ts: msg.ts, self: true })
    broadcastMessage(msg)
    els.messageInput.value = ''
}

function onJoinClick() {
    const room = els.roomInput.value.trim()
    if (!room) return
    localStorage.setItem('room', room)
    localStorage.setItem('name', els.nameInput.value.trim() || '')
    const url = new URL(window.location.href)
    url.searchParams.set('room', room)
    history.replaceState({}, '', url.toString())
    joinRoom(room)
}

function onCopyInvite() {
    const room = els.roomInput.value.trim() || 'public-room'
    const url = new URL(window.location.href)
    url.searchParams.set('room', room)
    navigator.clipboard.writeText(url.toString())
}

function onRequestPeers() {
    if (!p2pt) return
    p2pt.requestMorePeers().catch(() => { })
}

// Init
const init = () => {
    const initState = getInitialState()
    els.roomInput.value = initState.room
    els.nameInput.value = initState.name

    els.joinBtn.addEventListener('click', onJoinClick)
    els.leaveBtn.addEventListener('click', () => leaveRoom())
    els.copyInviteBtn.addEventListener('click', onCopyInvite)
    els.requestPeersBtn.addEventListener('click', onRequestPeers)
    els.sendBtn.addEventListener('click', onSendClick)
    els.messageInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') onSendClick()
    })

    // Auto-join on load
    joinRoom(initState.room)
}

if (window.P2PT) {
    init()
} else {
    window.addEventListener('load', init)
}


