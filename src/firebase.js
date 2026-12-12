import { initializeApp } from 'firebase/app';
import { getDatabase, ref, onValue } from 'firebase/database';
import { getAuth } from 'firebase/auth';

// Replace with your Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyAB9i2Ra8offf_W63inx0NDal_OBbACqwk",
  authDomain: "simulchess-daf26.firebaseapp.com",
  databaseURL: "https://simulchess-daf26-default-rtdb.firebaseio.com",
  projectId: "simulchess-daf26",
  storageBucket: "simulchess-daf26.firebasestorage.app",
  messagingSenderId: "1092507602888",
  appId: "1:1092507602888:web:7e8f791aec465d788d7afd"
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export const auth = getAuth(app);

let serverTimeOffset = 0;
onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
  const val = snap.val();
  if (typeof val === 'number') {
    serverTimeOffset = val;
  }
});

export function getServerNow() {
  return Date.now() + serverTimeOffset;
}
