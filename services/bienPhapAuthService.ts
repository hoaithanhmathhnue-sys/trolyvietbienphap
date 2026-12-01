/**
 * services/bienPhapAuthService.ts
 * Hệ thống Đăng nhập Firebase (Google / Email), Thanh toán VietQR SePay tự động 24/7
 * và Chống chia sẻ tài khoản nhiều máy (/sessions/{uid}) cho BIỆN PHÁP 2026.
 *
 * Dùng chung SePay Hub GIAOVIENAI (cong-game-3d-giaovienai-850a3 / MB Bank 88806091993)
 * — KHÔNG cần sửa firestore.rules hay thêm Webhook mới trên SePay.
 * — Giữ tương thích 100% với danh sách tài khoản cũ trong data/accounts.ts.
 */

import { accounts } from '../data/accounts';

export const APP_SCOPE = 'GAME:tro-ly-viet-bien-phap';
export const APP_PRICE = 199000;
export const APP_PRODUCT_TITLE = 'BIỆN PHÁP 2026 — Bản quyền vĩnh viễn';
export const APP_ORDER_PREFIX = 'GVB';

export const PAYMENT_INFO = {
  bankName: 'MB Bank',
  bankBin: '970422',
  bankShortCode: 'MB',
  accountNo: '88806091993',
  accountName: 'TRAN HOAI THANH',
  zaloPhone: '0348.296.773',
  zaloUrl: 'https://zalo.me/0348296773',
  offlineQrFallback: '/qr-mb-88806091993.jpg',
} as const;

const FIREBASE_SDK_VERSION = '10.14.1';
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAJuJH-s4dbGBJ9Vc27tXQnpNidPnTWsCc',
  authDomain: 'cong-game-3d-giaovienai-850a3.firebaseapp.com',
  projectId: 'cong-game-3d-giaovienai-850a3',
  storageBucket: 'cong-game-3d-giaovienai-850a3.firebasestorage.app',
  messagingSenderId: '63124222070',
  appId: '1:63124222070:web:759116aa68dec4cb126f57',
};

const ORDER_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

const STORAGE_KEYS = {
  legacyUnlocked: 'skkn_app_unlocked',
  legacyUser: 'skkn_logged_user',
  authMode: 'bp2026_auth_mode',
  machineId: 'bp2026_machine_id_v1',
  session: 'bp2026_fb_session_v1',
  entitlement: 'bp2026_fb_entitlement_v1',
  pendingOrder: 'bp2026_pending_order_v1',
} as const;

export interface AuthUserInfo {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
}

export interface KickedSessionInfo {
  email: string;
  device: string;
  at: number;
}

export interface PaymentOrderInfo {
  orderCode: string;
  uid: string;
  email?: string;
  machineId: string;
  scope: string;
  gameName: string;
  amount: number;
  buyerNote: string;
  status: string;
  licenseKey: string;
  createdAt: string;
  source: string;
}

export interface AuthSnapshot {
  ready: boolean;
  mode: 'none' | 'legacy' | 'firebase';
  unlocked: boolean;
  firebaseUser: AuthUserInfo | null;
  displayLabel: string;
  unlockSource: 'none' | 'legacy-login' | 'legacy-email' | 'sepay-account';
  checkingLicense: boolean;
  revoked: boolean;
  kicked: KickedSessionInfo | null;
  initError: string | null;
}

interface FirebaseModules {
  A: any;
  U: any;
  S: any;
  app: any;
  auth: any;
  db: any;
}

interface StoredSession {
  uid: string;
  sid: string;
}

interface StoredEntitlement {
  uid: string;
  email: string;
  name: string;
  scopes: string[];
  revoked: boolean;
  checkedAt: number;
}

function lsGet<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function lsSet(key: string, val: unknown): void {
  try {
    if (val === null || val === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota errors
  }
}

function randomFromAlphabet(alphabet: string, length: number): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function getOrCreateMachineId(): string {
  try {
    const existing = localStorage.getItem(STORAGE_KEYS.machineId) || '';
    if (/^GVAI-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(existing)) return existing;
    const mid = `GVAI-${randomFromAlphabet(ORDER_ALPHABET, 4)}-${randomFromAlphabet(ORDER_ALPHABET, 4)}`;
    localStorage.setItem(STORAGE_KEYS.machineId, mid);
    return mid;
  } catch {
    return `GVAI-${randomFromAlphabet(ORDER_ALPHABET, 4)}-${randomFromAlphabet(ORDER_ALPHABET, 4)}`;
  }
}

export function generateOrderCode(): string {
  return APP_ORDER_PREFIX + randomFromAlphabet(ORDER_ALPHABET, 7);
}

export function buildVietQrUrl(orderCode: string, amount: number = APP_PRICE): string {
  return (
    `https://img.vietqr.io/image/${encodeURIComponent(PAYMENT_INFO.bankBin)}-${encodeURIComponent(PAYMENT_INFO.accountNo)}-compact2.png` +
    `?amount=${encodeURIComponent(String(Math.round(amount)))}` +
    `&addInfo=${encodeURIComponent(orderCode)}` +
    `&accountName=${encodeURIComponent(PAYMENT_INFO.accountName)}`
  );
}

export function buildSepayQrUrl(orderCode: string, amount: number = APP_PRICE): string {
  return (
    `https://qr.sepay.vn/img?acc=${encodeURIComponent(PAYMENT_INFO.accountNo)}` +
    `&bank=${encodeURIComponent(PAYMENT_INFO.bankShortCode)}` +
    `&amount=${encodeURIComponent(String(Math.round(amount)))}` +
    `&des=${encodeURIComponent(orderCode)}` +
    `&template=compact`
  );
}

export function formatVnd(amount: number): string {
  return (Number(amount) || 0).toLocaleString('vi-VN') + 'đ';
}

function getDeviceLabel(): string {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const os = /Windows/i.test(ua)
    ? 'Windows'
    : /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
    ? 'iPhone/iPad'
    : /Mac OS X|Macintosh/i.test(ua)
    ? 'macOS'
    : /CrOS/i.test(ua)
    ? 'Chromebook'
    : /Linux/i.test(ua)
    ? 'Linux'
    : 'Thiết bị khác';
  const br = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
    ? 'Opera'
    : /coc_coc/i.test(ua)
    ? 'Cốc Cốc'
    : /Firefox\//.test(ua)
    ? 'Firefox'
    : /Chrome\//.test(ua)
    ? 'Chrome'
    : /Safari\//.test(ua)
    ? 'Safari'
    : 'Trình duyệt';
  return `${os} · ${br} (BienPhap)`.slice(0, 60);
}

const LEGACY_EMAIL_SET = new Set(
  accounts
    .map((a) => a.username.trim().toLowerCase())
    .filter((u) => u.includes('@'))
);

export function isLegacyPaidEmail(email?: string | null): boolean {
  if (!email) return false;
  return LEGACY_EMAIL_SET.has(email.trim().toLowerCase());
}

export function findLegacyAccount(username: string, password: string) {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser || !password) return null;
  return (
    accounts.find(
      (acc) =>
        acc.username.trim().toLowerCase() === cleanUser &&
        acc.password === password
    ) || null
  );
}

export function isLegacyUsernameKnown(username: string): boolean {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) return false;
  return accounts.some((acc) => acc.username.trim().toLowerCase() === cleanUser);
}

export function translateFirebaseAuthError(err: any): string {
  const code = (err && err.code) || '';
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const map: Record<string, string> = {
    'auth/invalid-email': 'Email chưa đúng định dạng.',
    'auth/missing-email': 'Vui lòng nhập email.',
    'auth/missing-password': 'Vui lòng nhập mật khẩu.',
    'auth/weak-password': 'Mật khẩu cần tối thiểu 6 ký tự.',
    'auth/email-already-in-use': 'Email này đã đăng ký tài khoản — vui lòng chuyển sang mục Đăng nhập.',
    'auth/invalid-credential': 'Sai email hoặc mật khẩu. Nếu chưa có tài khoản, hãy bấm "Tạo tài khoản mới".',
    'auth/invalid-login-credentials': 'Sai email hoặc mật khẩu. Nếu chưa có tài khoản, hãy bấm "Tạo tài khoản mới".',
    'auth/wrong-password': 'Mật khẩu không đúng.',
    'auth/user-not-found': 'Email chưa có tài khoản — hãy bấm "Tạo tài khoản mới" hoặc đăng nhập bằng Google.',
    'auth/too-many-requests': 'Thử đăng nhập quá nhiều lần, vui lòng đợi ít phút rồi thử lại.',
    'auth/popup-closed-by-user': 'Bạn đã đóng cửa sổ đăng nhập Google.',
    'auth/cancelled-popup-request': '',
    'auth/network-request-failed': 'Mất kết nối mạng, vui lòng kiểm tra Internet rồi thử lại.',
    'auth/unauthorized-domain': `Tên miền "${host}" chưa được cấp phép trên Firebase (Firebase Console → Authentication → Settings → Authorized domains).`,
    'auth/operation-not-allowed': 'Phương thức đăng nhập này chưa được bật trên Firebase.',
    'auth/user-disabled': 'Tài khoản này đã bị tạm khóa.',
  };
  if (code in map) return map[code];
  const raw = (err && (err.message || err.code)) || String(err || 'Lỗi không xác định');
  return `Không đăng nhập được: ${raw}`;
}

let fbSdkPromise: Promise<FirebaseModules> | null = null;

async function loadFirebaseSdk(): Promise<FirebaseModules> {
  if (fbSdkPromise) return fbSdkPromise;
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
  const appUrl = `${base}firebase-app.js`;
  const authUrl = `${base}firebase-auth.js`;
  const fsUrl = `${base}firebase-firestore.js`;

  fbSdkPromise = Promise.all([
    import(/* @vite-ignore */ appUrl),
    import(/* @vite-ignore */ authUrl),
    import(/* @vite-ignore */ fsUrl),
  ]).then(([A, U, S]) => {
    const app = A.getApps().length ? A.getApp() : A.initializeApp(FIREBASE_CONFIG);
    const auth = U.getAuth(app);
    const db = S.getFirestore(app);
    return { A, U, S, app, auth, db };
  });

  fbSdkPromise.catch(() => {
    fbSdkPromise = null;
  });

  return fbSdkPromise;
}

class BienPhapAuthController {
  private fb: FirebaseModules | null = null;
  private booted = false;
  private listeners = new Set<(snap: AuthSnapshot) => void>();
  private unsubs: Array<() => void> = [];
  private kickTimer: ReturnType<typeof setTimeout> | null = null;
  private orderUnsub: (() => void) | null = null;
  private entitlement: StoredEntitlement | null = lsGet<StoredEntitlement>(STORAGE_KEYS.entitlement);
  private snapshot: AuthSnapshot;

  constructor() {
    this.snapshot = this.buildInitialSnapshot();
  }

  private buildInitialSnapshot(): AuthSnapshot {
    const legacyState = this.readLegacyState();
    if (legacyState) {
      return {
        ready: true,
        mode: 'legacy',
        unlocked: true,
        firebaseUser: null,
        displayLabel: legacyState.username,
        unlockSource: 'legacy-login',
        checkingLicense: false,
        revoked: false,
        kicked: null,
        initError: null,
      };
    }

    return {
      ready: false,
      mode: 'none',
      unlocked: false,
      firebaseUser: null,
      displayLabel: '',
      unlockSource: 'none',
      checkingLicense: false,
      revoked: false,
      kicked: null,
      initError: null,
    };
  }

  private readLegacyState(): { username: string } | null {
    try {
      const unlocked = localStorage.getItem(STORAGE_KEYS.legacyUnlocked) === 'true';
      const user = localStorage.getItem(STORAGE_KEYS.legacyUser) || '';
      const mode = localStorage.getItem(STORAGE_KEYS.authMode) || '';
      if (mode === 'firebase') return null;
      if (unlocked && user && isLegacyUsernameKnown(user)) {
        return { username: user };
      }
      return null;
    } catch {
      return null;
    }
  }

  getSnapshot(): AuthSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snap: AuthSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    this.boot();
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<AuthSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((fn) => {
      try {
        fn(this.snapshot);
      } catch {
        // Ignore
      }
    });
  }

  private stopWatchers(): void {
    this.unsubs.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore
      }
    });
    this.unsubs = [];
    if (this.kickTimer) {
      clearTimeout(this.kickTimer);
      this.kickTimer = null;
    }
  }

  stopOrderWatch(): void {
    if (this.orderUnsub) {
      try {
        this.orderUnsub();
      } catch {
        // Ignore
      }
      this.orderUnsub = null;
    }
  }

  boot(): void {
    if (this.booted) return;
    this.booted = true;

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === STORAGE_KEYS.authMode && e.newValue === null && this.snapshot.mode === 'legacy') {
          this.emit({
            mode: 'none',
            unlocked: false,
            displayLabel: '',
            unlockSource: 'none',
          });
        }
      });
    }

    loadFirebaseSdk()
      .then((F) => {
        this.fb = F;
        F.U.getRedirectResult(F.auth).catch((err: any) => {
          const msg = translateFirebaseAuthError(err);
          if (msg) this.emit({ initError: msg });
        });
        F.U.onAuthStateChanged(F.auth, (user: any) => {
          void this.handleFirebaseUser(user);
        });
      })
      .catch((err) => {
        console.warn('[BienPhap Auth] Không tải được Firebase SDK:', err);
        const legacy = this.readLegacyState();
        this.emit({
          ready: true,
          mode: legacy ? 'legacy' : 'none',
          unlocked: Boolean(legacy),
          displayLabel: legacy ? legacy.username : '',
          unlockSource: legacy ? 'legacy-login' : 'none',
          initError: legacy
            ? null
            : 'Không kết nối được máy chủ đăng nhập Google/QR. Vui lòng kiểm tra Internet rồi tải lại trang.',
        });
      });
  }

  private async claimSession(F: FirebaseModules, user: any): Promise<StoredSession> {
    const local: StoredSession = {
      uid: user.uid,
      sid: randomFromAlphabet(SID_ALPHABET, 24),
    };
    lsSet(STORAGE_KEYS.session, local);
    await F.S.setDoc(F.S.doc(F.db, 'sessions', user.uid), {
      sid: local.sid,
      device: getDeviceLabel(),
      at: F.S.serverTimestamp(),
    });
    return local;
  }

  private confirmKick(sessRef: any): void {
    if (this.kickTimer) return;
    this.kickTimer = setTimeout(async () => {
      this.kickTimer = null;
      const F = this.fb;
      if (!F || !F.auth.currentUser) return;
      try {
        const snap = await F.S.getDocFromServer(sessRef);
        const cur = snap.exists() ? snap.data() : null;
        const mine = lsGet<StoredSession>(STORAGE_KEYS.session);
        if (cur && cur.sid && (!mine || mine.sid !== cur.sid)) {
          await this.kickOut(cur);
        }
      } catch {
        // Ignore
      }
    }, 2500);
  }

  private async kickOut(cur: any): Promise<void> {
    const F = this.fb;
    const email =
      (F && F.auth.currentUser && F.auth.currentUser.email) ||
      (this.snapshot.firebaseUser && this.snapshot.firebaseUser.email) ||
      '';
    const kicked: KickedSessionInfo = {
      email,
      device: (cur && cur.device) || 'một thiết bị khác',
      at: Date.now(),
    };
    lsSet(STORAGE_KEYS.session, null);
    lsSet(STORAGE_KEYS.entitlement, null);
    this.entitlement = null;
    this.stopWatchers();
    this.stopOrderWatch();
    try {
      localStorage.removeItem(STORAGE_KEYS.legacyUnlocked);
      localStorage.removeItem(STORAGE_KEYS.authMode);
    } catch {
      // Ignore
    }
    try {
      if (F) await F.U.signOut(F.auth);
    } catch {
      // Ignore
    }
    this.emit({
      ready: true,
      mode: 'none',
      unlocked: false,
      firebaseUser: null,
      displayLabel: '',
      unlockSource: 'none',
      checkingLicense: false,
      revoked: false,
      kicked,
    });
  }

  private evaluateEntitlement(user: AuthUserInfo, ent: StoredEntitlement | null): {
    unlocked: boolean;
    unlockSource: AuthSnapshot['unlockSource'];
    revoked: boolean;
  } {
    if (ent && ent.uid === user.uid && ent.revoked === true) {
      return { unlocked: false, unlockSource: 'none', revoked: true };
    }
    if (ent && ent.uid === user.uid && Array.isArray(ent.scopes) && ent.scopes.includes(APP_SCOPE)) {
      return { unlocked: true, unlockSource: 'sepay-account', revoked: false };
    }
    if (isLegacyPaidEmail(user.email)) {
      return { unlocked: true, unlockSource: 'legacy-email', revoked: false };
    }
    return { unlocked: false, unlockSource: 'none', revoked: false };
  }

  private async handleFirebaseUser(user: any): Promise<void> {
    const F = this.fb;
    this.stopWatchers();

    if (!user) {
      this.entitlement = null;
      lsSet(STORAGE_KEYS.entitlement, null);
      const legacy = this.readLegacyState();
      if (legacy) {
        this.emit({
          ready: true,
          mode: 'legacy',
          unlocked: true,
          firebaseUser: null,
          displayLabel: legacy.username,
          unlockSource: 'legacy-login',
          checkingLicense: false,
          revoked: false,
        });
      } else {
        this.emit({
          ready: true,
          mode: 'none',
          unlocked: false,
          firebaseUser: null,
          displayLabel: '',
          unlockSource: 'none',
          checkingLicense: false,
          revoked: false,
        });
      }
      return;
    }

    const fbUser: AuthUserInfo = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
    };

    try {
      localStorage.setItem(STORAGE_KEYS.authMode, 'firebase');
      localStorage.setItem(STORAGE_KEYS.legacyUser, fbUser.email || fbUser.displayName || fbUser.uid);
    } catch {
      // Ignore
    }

    const cached = this.entitlement && this.entitlement.uid === fbUser.uid ? this.entitlement : null;
    const preEval = this.evaluateEntitlement(fbUser, cached);

    this.emit({
      ready: true,
      mode: 'firebase',
      firebaseUser: fbUser,
      displayLabel: fbUser.email || fbUser.displayName || 'Tài khoản Google',
      unlocked: preEval.unlocked,
      unlockSource: preEval.unlockSource,
      revoked: preEval.revoked,
      checkingLicense: !preEval.unlocked,
      kicked: null,
      initError: null,
    });

    if (!F) return;

    const sessRef = F.S.doc(F.db, 'sessions', user.uid);
    try {
      const local = lsGet<StoredSession>(STORAGE_KEYS.session);
      if (!local || local.uid !== user.uid) {
        await this.claimSession(F, user);
      } else {
        const snap = await F.S.getDoc(sessRef);
        const cur = snap.exists() ? snap.data() : null;
        if (!cur) await this.claimSession(F, user);
        else if (cur.sid !== local.sid) this.confirmKick(sessRef);
      }
    } catch (err: any) {
      console.warn('[BienPhap Auth] Không kiểm tra được phiên đăng nhập:', err?.code || err?.message);
    }

    if (!F.auth.currentUser || F.auth.currentUser.uid !== user.uid) return;

    this.unsubs.push(
      F.S.onSnapshot(
        sessRef,
        (snap: any) => {
          const cur = snap.exists() ? snap.data() : null;
          const mine = lsGet<StoredSession>(STORAGE_KEYS.session);
          if (cur && cur.sid && (!mine || mine.sid !== cur.sid)) {
            this.confirmKick(sessRef);
          }
        },
        (err: any) => console.warn('[BienPhap Auth] Theo dõi phiên lỗi:', err?.code)
      )
    );

    const accRef = F.S.doc(F.db, 'accounts', user.uid);
    this.unsubs.push(
      F.S.onSnapshot(
        accRef,
        (snap: any) => {
          const d = snap.exists() ? snap.data() || {} : {};
          const nextEnt: StoredEntitlement = {
            uid: user.uid,
            email: user.email || d.email || '',
            name: user.displayName || '',
            scopes: Array.isArray(d.scopes)
              ? d.scopes.filter((s: unknown) => typeof s === 'string').slice(0, 60)
              : [],
            revoked: d.revoked === true,
            checkedAt: Date.now(),
          };
          this.entitlement = nextEnt;
          lsSet(STORAGE_KEYS.entitlement, nextEnt);

          const res = this.evaluateEntitlement(fbUser, nextEnt);
          if (res.unlocked) {
            this.clearPendingOrder();
          }
          this.emit({
            ready: true,
            mode: 'firebase',
            firebaseUser: fbUser,
            displayLabel: fbUser.email || fbUser.displayName || 'Tài khoản Google',
            unlocked: res.unlocked,
            unlockSource: res.unlockSource,
            revoked: res.revoked,
            checkingLicense: false,
          });
        },
        (err: any) => {
          console.warn('[BienPhap Auth] Không đọc được bản quyền từ Firestore:', err?.code);
          const fallbackRes = this.evaluateEntitlement(fbUser, this.entitlement);
          this.emit({
            checkingLicense: false,
            unlocked: fallbackRes.unlocked,
            unlockSource: fallbackRes.unlockSource,
            revoked: fallbackRes.revoked,
          });
        }
      )
    );
  }

  loginLegacy(username: string): void {
    try {
      localStorage.setItem(STORAGE_KEYS.legacyUnlocked, 'true');
      localStorage.setItem(STORAGE_KEYS.legacyUser, username);
      localStorage.setItem(STORAGE_KEYS.authMode, 'legacy');
    } catch {
      // Ignore
    }
    this.emit({
      ready: true,
      mode: 'legacy',
      unlocked: true,
      firebaseUser: null,
      displayLabel: username,
      unlockSource: 'legacy-login',
      checkingLicense: false,
      revoked: false,
      kicked: null,
      initError: null,
    });
  }

  async signInGoogle(): Promise<void> {
    const F = await loadFirebaseSdk();
    this.fb = F;
    lsSet(STORAGE_KEYS.session, null);
    const provider = new F.U.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await F.U.signInWithPopup(F.auth, provider);
    } catch (err: any) {
      if (
        err &&
        (err.code === 'auth/popup-blocked' ||
          err.code === 'auth/operation-not-supported-in-this-environment')
      ) {
        await F.U.signInWithRedirect(F.auth, provider);
        return;
      }
      throw err;
    }
  }

  async signInEmail(email: string, password: string): Promise<void> {
    const F = await loadFirebaseSdk();
    this.fb = F;
    lsSet(STORAGE_KEYS.session, null);
    await F.U.signInWithEmailAndPassword(F.auth, email.trim(), password);
  }

  async signUpEmail(email: string, password: string): Promise<void> {
    const F = await loadFirebaseSdk();
    this.fb = F;
    lsSet(STORAGE_KEYS.session, null);
    await F.U.createUserWithEmailAndPassword(F.auth, email.trim(), password);
  }

  async resetPassword(email: string): Promise<void> {
    const F = await loadFirebaseSdk();
    this.fb = F;
    await F.U.sendPasswordResetEmail(F.auth, email.trim());
  }

  async signOut(): Promise<void> {
    this.stopWatchers();
    this.stopOrderWatch();
    this.clearPendingOrder();
    this.entitlement = null;
    lsSet(STORAGE_KEYS.session, null);
    lsSet(STORAGE_KEYS.entitlement, null);
    try {
      localStorage.removeItem(STORAGE_KEYS.legacyUnlocked);
      localStorage.removeItem(STORAGE_KEYS.legacyUser);
      localStorage.removeItem(STORAGE_KEYS.authMode);
    } catch {
      // Ignore
    }
    try {
      const F = this.fb || (await loadFirebaseSdk());
      if (F && F.auth && F.auth.currentUser) {
        await F.U.signOut(F.auth);
      }
    } catch {
      // Ignore
    }
    this.emit({
      ready: true,
      mode: 'none',
      unlocked: false,
      firebaseUser: null,
      displayLabel: '',
      unlockSource: 'none',
      checkingLicense: false,
      revoked: false,
      kicked: null,
    });
  }

  clearKickedNotice(): void {
    if (this.snapshot.kicked) {
      this.emit({ kicked: null });
    }
  }

  getPendingOrderForCurrentUser(): PaymentOrderInfo | null {
    const user = this.snapshot.firebaseUser;
    if (!user) return null;
    const saved = lsGet<PaymentOrderInfo>(STORAGE_KEYS.pendingOrder);
    if (!saved || saved.uid !== user.uid || saved.scope !== APP_SCOPE) return null;
    const createdMs = Date.parse(saved.createdAt || '');
    if (!Number.isFinite(createdMs) || Date.now() - createdMs > 90 * 60 * 1000) {
      this.clearPendingOrder();
      return null;
    }
    return saved;
  }

  clearPendingOrder(): void {
    lsSet(STORAGE_KEYS.pendingOrder, null);
  }

  async createOrReuseOrder(forceNew = false): Promise<PaymentOrderInfo> {
    const F = this.fb || (await loadFirebaseSdk());
    this.fb = F;
    const user = F.auth.currentUser;
    if (!user) {
      throw new Error('Vui lòng đăng nhập trước khi tạo mã QR thanh toán.');
    }

    if (!forceNew) {
      const reused = this.getPendingOrderForCurrentUser();
      if (reused) return reused;
    }

    const orderCode = generateOrderCode();
    const machineId = getOrCreateMachineId();
    const noteBase = [user.displayName, user.email].filter(Boolean).join(' · ') || user.uid;

    const data: PaymentOrderInfo = {
      orderCode,
      uid: user.uid,
      machineId,
      scope: APP_SCOPE,
      gameName: APP_PRODUCT_TITLE,
      amount: APP_PRICE,
      buyerNote: (`[BIENPHAP] ${noteBase}`).slice(0, 220),
      status: 'pending',
      licenseKey: '',
      createdAt: new Date().toISOString(),
      source: 'tro-ly-viet-bien-phap',
    };
    if (user.email) {
      data.email = String(user.email).slice(0, 200);
    }

    await F.S.setDoc(F.S.doc(F.db, 'orders', orderCode), data);
    lsSet(STORAGE_KEYS.pendingOrder, data);
    return data;
  }

  watchOrder(orderCode: string, onPaid: (orderData: any) => void): () => void {
    this.stopOrderWatch();
    if (!this.fb || !orderCode) return () => {};
    const F = this.fb;
    this.orderUnsub = F.S.onSnapshot(
      F.S.doc(F.db, 'orders', orderCode),
      (snap: any) => {
        const d = snap.exists() ? snap.data() : null;
        if (d && (d.status === 'paid' || d.status === 'approved')) {
          this.stopOrderWatch();
          this.clearPendingOrder();
          onPaid(d);
        }
      },
      () => {
        // Ignore
      }
    );
    return () => this.stopOrderWatch();
  }

  async checkPaymentNow(orderCode?: string): Promise<{ paid: boolean; status: string }> {
    const F = this.fb || (await loadFirebaseSdk());
    this.fb = F;
    const user = F.auth.currentUser;
    if (!user) return { paid: false, status: 'not_logged_in' };

    try {
      const accSnap = await F.S.getDocFromServer(F.S.doc(F.db, 'accounts', user.uid));
      if (accSnap.exists()) {
        const d = accSnap.data() || {};
        const scopes = Array.isArray(d.scopes) ? d.scopes : [];
        if (d.revoked !== true && scopes.includes(APP_SCOPE)) {
          const nextEnt: StoredEntitlement = {
            uid: user.uid,
            email: user.email || d.email || '',
            name: user.displayName || '',
            scopes: scopes.filter((s: unknown) => typeof s === 'string').slice(0, 60),
            revoked: false,
            checkedAt: Date.now(),
          };
          this.entitlement = nextEnt;
          lsSet(STORAGE_KEYS.entitlement, nextEnt);
          this.clearPendingOrder();
          this.emit({
            unlocked: true,
            unlockSource: 'sepay-account',
            revoked: false,
            checkingLicense: false,
          });
          return { paid: true, status: 'paid' };
        }
      }
    } catch {
      // Continue
    }

    if (orderCode) {
      const ordSnap = await F.S.getDocFromServer(F.S.doc(F.db, 'orders', orderCode));
      if (ordSnap.exists()) {
        const d = ordSnap.data() || {};
        if (d.status === 'paid' || d.status === 'approved') {
          this.clearPendingOrder();
          this.emit({
            unlocked: true,
            unlockSource: 'sepay-account',
            revoked: false,
            checkingLicense: false,
          });
          return { paid: true, status: String(d.status) };
        }
        return { paid: false, status: String(d.status || 'pending') };
      }
    }

    return { paid: false, status: 'pending' };
  }
}

export const bienPhapAuthService = new BienPhapAuthController();
