// 서버 없이 두 브라우저를 잇는다. 서로의 연결 정보를 짧은 코드로 만들어 메신저로 주고받는다.
//
// 보통은 한쪽이 제안하고 다른 쪽이 답하는데, 답을 만든 쪽은 곧바로 연결을 시도하다가 수십 초 안에 포기한다.
// 사람이 코드를 옮기는 동안을 기다릴 수 있게, 둘 다 제안을 만들고 상대의 코드를 답으로 바꿔 넣는다.
// 그러면 상대의 코드를 넣기 전에는 아무도 시도하지 않는다. 누가 먼저인지는 코드의 크기로 정한다.

/** 밖에서 보이는 내 주소를 알려 주는 공개 서버. 게임 내용은 지나가지 않는다. */
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
/** 주소를 찾는 데 쓰는 시간. 이만큼 지나면 찾은 것만으로 코드를 만든다. */
const GATHER_MS = 4000;
/** 밖에서 보이는 주소를 하나 찾은 뒤 다른 주소를 더 기다리는 시간 */
const MORE_MS = 600;
const FORMAT = 1;
const KINDS = ['host4', 'srflx4', 'host6', 'srflx6', 'mdns'];

/** 배포한 버전. 두 사람의 계산이 같으려면 같은 파일을 쓰고 있어야 한다. */
const BUILD = new URL(import.meta.url).searchParams.get('v') ?? '';

function fnv(bytes, h = 0x811c9dc5) {
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h;
}
const text = (s) => new TextEncoder().encode(s);
const word = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function ip6Bytes(s) {
  const [head, tail] = s.split('::');
  const part = (x) => (x ? x.split(':') : []);
  const [a, b] = [part(head), part(tail)];
  const all = tail === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  return all.length === 8 ? all.flatMap((h) => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]) : null;
}

/** 주소 하나를 [종류, 주소 바이트]로. 옮길 수 없는 주소면 null */
function packAddress(address, type) {
  const reflex = type === 'srflx' ? 1 : 0;
  const id = address.match(/^([0-9a-f-]{36})\.local$/i)?.[1];
  if (id) return [4, id.replace(/-/g, '').match(/../g).map((h) => parseInt(h, 16))];
  if (/^\d+(\.\d+){3}$/.test(address)) return [reflex, address.split('.').map(Number)];
  const six = address.includes(':') && !address.includes('.') && ip6Bytes(address);
  return six ? [2 + reflex, six] : null;
}

function readAddress(kind, take) {
  if (kind < 2) return take(4).join('.');
  const hex = [...take(16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return kind < 4 ? hex.match(/..../g).join(':') : `${hex.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')}.local`;
}

function encode(sdp, rules) {
  const find = (re) => sdp.match(re)?.[1].trim();
  const [user, pass] = [find(/a=ice-ufrag:(.*)/), find(/a=ice-pwd:(.*)/)].map(text);
  const print = find(/a=fingerprint:sha-256 (.*)/i).split(':').map((h) => parseInt(h, 16));
  const spots = new Map();
  for (const [, address, port, type] of sdp.matchAll(/a=candidate:\S+ 1 udp \S+ (\S+) (\d+) typ (host|srflx)/gi)) {
    const packed = packAddress(address, type);
    if (packed && spots.size < 8) spots.set(`${address} ${port}`, [packed[0], Number(port) & 255, Number(port) >> 8, ...packed[1]]);
  }
  const body = [
    FORMAT, ...word(fnv(text(BUILD), rules)), ...print,
    user.length, ...user, pass.length, ...pass, ...[...spots.values()].flat(),
  ];
  return toBase64([...body, ...word(fnv(body)).slice(0, 2)]);
}

/** 코드를 읽는다. 잘렸거나 잘못 붙여 넣었으면 {error: 'broken'}, 버전이 다르면 {error: 'version'} */
function decode(code, rules) {
  try {
    const all = fromBase64(code);
    const body = all.slice(0, -2);
    const sum = word(fnv(body));
    if (all.at(-2) !== sum[0] || all.at(-1) !== sum[1]) return { error: 'broken' };
    let at = 0;
    const take = (n) => {
      if (at + n > body.length) throw new Error('짧음');
      return body.slice(at, (at += n));
    };
    const own = [FORMAT, ...word(fnv(text(BUILD), rules))];
    if (take(5).some((b, i) => b !== own[i])) return { error: 'version' };
    const print = take(32);
    const string = () => {
      const s = String.fromCharCode(...take(take(1)[0]));
      if (!/^[A-Za-z0-9+/_-]{1,256}$/.test(s)) throw new Error('글자');
      return s;
    };
    const [user, pass] = [string(), string()];
    const spots = [];
    while (at < body.length) {
      const [kind, low, high] = take(3);
      if (!KINDS[kind]) throw new Error('종류');
      spots.push({ kind, port: low + high * 256, address: readAddress(kind, take) });
    }
    return { print, user, pass, spots };
  } catch {
    return { error: 'broken' };
  }
}

/** 상대의 코드를 답(answer)으로 꾸민다. */
function answerFrom({ print, user, pass, spots }, peerActive) {
  const hex = [...print].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const line = ({ kind, port, address }, i) => {
    const reflex = kind === 1 || kind === 3;
    const priority = (reflex ? 100 : 126) * 2 ** 24 + (65535 - i) * 256 + 255;
    return `a=candidate:${i + 1} 1 udp ${priority} ${address} ${port} typ ${reflex ? 'srflx raddr 0.0.0.0 rport 0' : 'host'}`;
  };
  return [
    'v=0', 'o=- 1 1 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=mid:0',
    `a=ice-ufrag:${user}`, `a=ice-pwd:${pass}`, `a=fingerprint:sha-256 ${hex}`,
    `a=setup:${peerActive ? 'active' : 'passive'}`, 'a=sctp-port:5000', 'a=max-message-size:65536',
    ...spots.map(line), 'a=end-of-candidates', '',
  ].join('\r\n');
}

/** 상대가 연결을 누르기를 기다리는 시간 (ms) */
export const WAIT = 60_000;

/** 붙여 넣은 글에서 코드만 고른다. 링크째로 붙여도 된다. */
export const findCode = (pasted) => pasted.match(/[A-Za-z0-9_-]{80,}/g)?.at(-1) ?? null;

export class Link {
  /** 내 코드를 만든다. @param rules 규칙이 같은지 견주는 값 (DuelSim.rules()) */
  static async open(rules, { stun = STUN } = {}) {
    const link = new Link();
    link.rules = rules;
    const pc = (link.pc = new RTCPeerConnection({ iceServers: stun }));
    // 늦게 온 입력은 쓸모가 없고 다음 묶음에 다시 들어 있으므로, 순서를 맞추거나 다시 보내지 않는다
    const channel = (link.channel = pc.createDataChannel('duel', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 }));
    channel.binaryType = 'arraybuffer';
    channel.onmessage = ({ data }) => link.onpacket?.(new Uint8Array(data));
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((done) => {
      const check = () => pc.iceGatheringState === 'complete' && done();
      pc.addEventListener('icegatheringstatechange', check);
      pc.addEventListener('icecandidate', ({ candidate }) => candidate?.candidate.includes(' typ srflx') && setTimeout(done, MORE_MS));
      setTimeout(done, GATHER_MS);
      check();
    });
    link.code = encode(pc.localDescription.sdp, rules);
    return link;
  }

  /** 상대의 코드로 잇는다. 이어지면 {me: 0|1}, 안 되면 {error: 'broken' | 'version' | 'self' | 'failed'} */
  async connect(peerCode, limit = WAIT) {
    if (peerCode === this.code) return { error: 'self' };
    const peer = decode(peerCode, this.rules);
    if (peer.error) return peer;
    const me = peerCode < this.code ? 1 : 0;
    const { pc, channel } = this;
    try {
      // 0번은 기다리고 1번이 먼저 말을 건다
      await pc.setRemoteDescription({ type: 'answer', sdp: answerFrom(peer, me === 0) });
    } catch {
      return { error: 'broken' };
    }
    const opened = await new Promise((done) => {
      if (channel.readyState === 'open') done(true);
      channel.addEventListener('open', () => done(true));
      channel.addEventListener('close', () => done(false));
      setTimeout(() => done(false), limit);
    });
    if (!opened) {
      this.close();
      return { error: 'failed' };
    }
    return { me };
  }

  /** 상대가 나갔거나 끊겼는지 */
  get lost() {
    return this.channel.readyState !== 'open' || ['failed', 'closed'].includes(this.pc.connectionState);
  }

  send(bytes) {
    if (this.channel.readyState === 'open' && this.channel.bufferedAmount < 4096) this.channel.send(bytes);
  }

  close() {
    this.pc.close();
  }
}
