import { initializeApp } from 'firebase/app';
import { getDatabase, ref, onValue, set, update, get, push, remove } from 'firebase/database';

let db = null;
let useFirebaseReal = false;

// Default Demo Firebase Config fallback
const defaultFirebaseConfig = {
  apiKey: "AIzaSyDemoConfigKeyForQuidditch2026",
  authDomain: "quidditch-penalty-shootout.firebaseapp.com",
  databaseURL: "https://quidditch-penalty-shootout-default-rtdb.firebaseio.com",
  projectId: "quidditch-penalty-shootout",
  storageBucket: "quidditch-penalty-shootout.appspot.com",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef123456"
};

// Fallback Mock Local Storage DB for instant dual-tab/window testing
class LocalMockDB {
  constructor() {
    this.listeners = new Map();
    this.channel = new BroadcastChannel('quidditch_rtdb_channel');
    
    this.channel.onmessage = (event) => {
      const { path, value } = event.data;
      // Persist to localStorage so reads in this tab see the latest data
      if (value !== null && value !== undefined) {
        localStorage.setItem('quidditch_db_' + path, JSON.stringify(value));
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          this._flattenAndStore(path, value);
        }
      } else {
        localStorage.removeItem('quidditch_db_' + path);
      }
      this.triggerListeners(path, value);
    };

    window.addEventListener('storage', (e) => {
      if (e.key && e.key.startsWith('quidditch_db_')) {
        const path = e.key.replace('quidditch_db_', '');
        const val = e.newValue ? JSON.parse(e.newValue) : null;
        this.triggerListeners(path, val);
      }
    });
  }

  setVal(path, val) {
    // Store the full object at the path key
    localStorage.setItem('quidditch_db_' + path, JSON.stringify(val));
    // Also fan-out sub-keys so getVal aggregation finds children
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      this._flattenAndStore(path, val);
    }
    this.channel.postMessage({ path, value: val });
    this.triggerListeners(path, val);
    return Promise.resolve();
  }

  _flattenAndStore(basePath, obj) {
    Object.keys(obj).forEach(key => {
      const childPath = basePath + '/' + key;
      const childVal = obj[key];
      localStorage.setItem('quidditch_db_' + childPath, JSON.stringify(childVal));
      if (childVal && typeof childVal === 'object' && !Array.isArray(childVal)) {
        this._flattenAndStore(childPath, childVal);
      }
    });
  }

  getVal(path) {
    const direct = localStorage.getItem('quidditch_db_' + path);
    if (direct !== null) {
      try { return Promise.resolve(JSON.parse(direct)); } catch (e) {}
    }
    // Aggregate sub-keys if searching a collection path like 'teams' or 'matches'
    const obj = {};
    const prefix = 'quidditch_db_' + path + '/';
    let foundAny = false;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) {
        // Only take the immediate child segment (avoid double-counting nested)
        const remainder = key.replace(prefix, '');
        const immediateChild = remainder.split('/')[0];
        if (!obj.hasOwnProperty(immediateChild)) {
          const childPath = path + '/' + immediateChild;
          const childRaw = localStorage.getItem('quidditch_db_' + childPath);
          if (childRaw !== null) {
            try { obj[immediateChild] = JSON.parse(childRaw); foundAny = true; } catch (e) {}
          }
        }
      }
    }
    return Promise.resolve(foundAny ? obj : null);
  }

  updateVal(path, updates) {
    return this.getVal(path).then(current => {
      const base = (current && typeof current === 'object') ? { ...current } : {};
      // Handle Firebase-style nested keys like 'teamA/score'
      Object.keys(updates).forEach(key => {
        if (key.includes('/')) {
          const parts = key.split('/');
          let cursor = base;
          for (let i = 0; i < parts.length - 1; i++) {
            if (!cursor[parts[i]] || typeof cursor[parts[i]] !== 'object') {
              cursor[parts[i]] = {};
            }
            cursor = cursor[parts[i]];
          }
          cursor[parts[parts.length - 1]] = updates[key];
        } else {
          base[key] = updates[key];
        }
      });
      return this.setVal(path, base);
    });
  }

  removeVal(path) {
    localStorage.removeItem('quidditch_db_' + path);
    this.channel.postMessage({ path, value: null });
    this.triggerListeners(path, null);
    return Promise.resolve();
  }

  listen(path, callback) {
    if (!this.listeners.has(path)) {
      this.listeners.set(path, new Set());
    }
    this.listeners.get(path).add(callback);

    // Immediate initial call
    this.getVal(path).then(val => callback(val));

    // Return unsubscribe function
    return () => {
      if (this.listeners.has(path)) {
        this.listeners.get(path).delete(callback);
      }
    };
  }

  triggerListeners(path, value) {
    if (this.listeners.has(path)) {
      this.listeners.get(path).forEach(cb => cb(value));
    }
    // Also trigger parent path listeners if child path changes.
    // Debounced per-listenerPath to avoid duplicate rapid-fire calls when
    // multiple child writes happen in quick succession (e.g. attackerChoice
    // then defenderChoice both trigger the parent match listener).
    if (!this._debounceTimers) this._debounceTimers = new Map();
    this.listeners.forEach((set, listenerPath) => {
      if (path.startsWith(listenerPath) && path !== listenerPath) {
        if (this._debounceTimers.has(listenerPath)) {
          clearTimeout(this._debounceTimers.get(listenerPath));
        }
        this._debounceTimers.set(listenerPath, setTimeout(() => {
          this._debounceTimers.delete(listenerPath);
          this.getVal(listenerPath).then(val => set.forEach(cb => cb(val)));
        }, 16)); // one animation frame — collapses burst writes into a single callback
      }
    });
  }
}

const mockDB = new LocalMockDB();

export function initFirebase(customConfig = null) {
  const config = customConfig || getStoredConfig();
  try {
    if (config && config.databaseURL && config.databaseURL.startsWith("https://")) {
      const app = initializeApp(config);
      db = getDatabase(app);
      useFirebaseReal = true;
      console.log("Firebase Realtime Database initialized!", config.databaseURL);
    } else {
      useFirebaseReal = false;
      console.log("Using High-Speed Local BroadcastChannel DB Engine for instant dual-tab sync!");
    }
  } catch (err) {
    console.warn("Firebase init warning, defaulting to Mock DB:", err);
    useFirebaseReal = false;
  }
}

export function saveCustomConfig(config) {
  localStorage.setItem('quidditch_firebase_config', JSON.stringify(config));
  initFirebase(config);
}

export function getStoredConfig() {
  const raw = localStorage.getItem('quidditch_firebase_config');
  if (raw) return JSON.parse(raw);

  const envDbUrl = (import.meta.env.VITE_FIREBASE_DATABASE_URL || import.meta.env.VITE_FIREBASE_DB_URL || '').trim();
  if (envDbUrl && envDbUrl.startsWith('https://')) {
    return {
      apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyDemoConfigKey").trim(),
      authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "").trim(),
      databaseURL: envDbUrl,
      projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || "").trim(),
      storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "").trim(),
      messagingSenderId: (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "").trim(),
      appId: (import.meta.env.VITE_FIREBASE_APP_ID || "").trim()
    };
  }
  return null;
}

// Database Abstraction Layer API
export function listenToPath(path, callback) {
  if (useFirebaseReal && db) {
    const dbRef = ref(db, path);
    return onValue(dbRef, (snapshot) => {
      callback(snapshot.val());
    });
  } else {
    return mockDB.listen(path, callback);
  }
}

export function writeToPath(path, data) {
  if (useFirebaseReal && db) {
    return set(ref(db, path), data);
  } else {
    return mockDB.setVal(path, data);
  }
}

export function updatePath(path, updates) {
  if (useFirebaseReal && db) {
    return update(ref(db, path), updates);
  } else {
    return mockDB.updateVal(path, updates);
  }
}

export function readPath(path) {
  if (useFirebaseReal && db) {
    return get(ref(db, path)).then(snap => snap.val());
  } else {
    return mockDB.getVal(path);
  }
}

export function deletePath(path) {
  if (useFirebaseReal && db) {
    return remove(ref(db, path));
  } else {
    return mockDB.removeVal(path);
  }
}

// Initialize on load
initFirebase();

// Wipe all quidditch game data (rooms, matches, bracket, teams) from localStorage
// Call this if you suspect stale data is causing issues
export function clearAllGameData() {
  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('quidditch_db_')) {
      keysToRemove.push(key);
    }
  }
  keysToRemove.forEach(k => localStorage.removeItem(k));
  console.log(`[MockDB] Cleared ${keysToRemove.length} game data keys.`);
}

// Auto-clear stale data when schema version changes
const SCHEMA_VERSION = 'v3';
if (localStorage.getItem('quidditch_schema_version') !== SCHEMA_VERSION) {
  clearAllGameData();
  localStorage.setItem('quidditch_schema_version', SCHEMA_VERSION);
  console.log('[MockDB] Schema updated — cleared stale game data.');
}
