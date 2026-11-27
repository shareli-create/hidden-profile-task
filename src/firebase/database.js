import { collection, doc, addDoc, updateDoc, getDocs, onSnapshot, query, where, serverTimestamp, getDoc, deleteDoc, arrayUnion } from 'firebase/firestore';
import { db } from './config';

// The English version keeps all of its data under en/data/... so its sessions,
// "start new session" and "delete all" never touch the Hebrew version's data.
const DATA_ROOT = ['en', 'data'];
const enCol = (name) => collection(db, ...DATA_ROOT, name);
const enDoc = (name, id) => doc(db, ...DATA_ROOT, name, id);

// Lists are queried by sessionId only and sorted here, so they never depend on a
// composite index existing in Firestore (a missing index makes the query fail and the list come back empty).
const millis = (ts) => (ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Number.MAX_SAFE_INTEGER);
const byField = (field, dir = 1) => (a, b) => dir * (millis(a[field]) - millis(b[field]));

export const createSession = async (sessionData) => {
  try {
    const docRef = await addDoc(enCol('sessions'), {
      ...sessionData,
      createdAt: serverTimestamp(),
      status: 'active',
      currentStage: 'identity'
    });
    return { id: docRef.id, success: true };
  } catch (error) {
    console.error('Error creating session:', error);
    throw error;
  }
};

export const getSession = (sessionId, callback) => {
  const sessionRef = enDoc('sessions', sessionId);
  return onSnapshot(sessionRef, (docSnap) => {
    if (docSnap.exists()) {
      callback({ id: docSnap.id, ...docSnap.data() });
    } else {
      callback(null);
    }
  }, (error) => {
    console.error('Error listening to session:', error);
    callback(null);
  });
};

export const updateSessionStage = async (sessionId, stage, additionalData = {}) => {
  try {
    const sessionRef = enDoc('sessions', sessionId);
    await updateDoc(sessionRef, {
      currentStage: stage,
      updatedAt: serverTimestamp(),
      ...additionalData
    });
    return { success: true };
  } catch (error) {
    console.error('Error updating session stage:', error);
    throw error;
  }
};

export const addParticipant = async (sessionId, participantData) => {
  try {
    const docRef = await addDoc(enCol('participants'), {
      sessionId,
      ...participantData,
      joinedAt: serverTimestamp(),
      status: 'active'
    });
    return { id: docRef.id, success: true };
  } catch (error) {
    console.error('Error adding participant:', error);
    throw error;
  }
};

// One-time list of a session's participants (used to refuse a name that is already taken).
export const listParticipants = async (sessionId) => {
  const snap = await getDocs(query(enCol('participants'), where('sessionId', '==', sessionId)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.status === 'active');
};

export const getParticipants = (sessionId, callback) => {
  const q = query(enCol('participants'), where('sessionId', '==', sessionId));
  return onSnapshot(q, (querySnapshot) => {
    const participants = [];
    querySnapshot.forEach((docSnap) => {
      const p = { id: docSnap.id, ...docSnap.data() };
      if (p.status === 'active') participants.push(p);
    });
    participants.sort(byField('joinedAt'));
    callback(participants);
  }, (error) => {
    console.error('Error listening to participants:', error);
    callback([]);
  });
};

// Each group gets one designated phone (recorderId) that enters the group decision and the ratings.
export const createGroups = async (sessionId, groups) => {
  try {
    const batch = [];
    for (const group of groups) {
      const recorderId = group.recorderId || group.members[0]?.id || null;
      const docRef = await addDoc(enCol('groups'), {
        sessionId,
        ...group,
        recorderId,
        readyMembers: {},
        approvals: {},
        createdAt: serverTimestamp()
      });
      batch.push({ id: docRef.id, ...group, recorderId });
    }
    return { groups: batch, success: true };
  } catch (error) {
    console.error('Error creating groups:', error);
    throw error;
  }
};

export const getGroups = (sessionId, callback) => {
  const q = query(enCol('groups'), where('sessionId', '==', sessionId));
  return onSnapshot(q, (querySnapshot) => {
    const groups = [];
    querySnapshot.forEach((docSnap) => {
      groups.push({ id: docSnap.id, ...docSnap.data() });
    });
    groups.sort(byField('createdAt'));
    callback(groups);
  }, (error) => {
    console.error('Error listening to groups:', error);
    callback([]);
  });
};

// The phone that enters the group's decision and ratings (older groups have no recorderId: first member).
export const recorderOf = (group) => {
  if (!group || !group.members || group.members.length === 0) return null;
  return group.members.find(m => m.id === group.recorderId) || group.members[0];
};

export const setGroupRecorder = async (groupId, participantId) => {
  await updateDoc(enDoc('groups', groupId), { recorderId: participantId, updatedAt: serverTimestamp() });
  return { success: true };
};

// Add participants who are not in any group yet, one at a time to the currently smallest group.
export const assignToGroups = async (groups, participants) => {
  const sizes = groups.map(g => ({ id: g.id, size: (g.members || []).length }));
  for (const p of participants) {
    sizes.sort((a, b) => a.size - b.size);
    const target = sizes[0];
    await updateDoc(enDoc('groups', target.id), {
      members: arrayUnion({ id: p.id, name: p.name }),
      updatedAt: serverTimestamp()
    });
    target.size++;
  }
  return { success: true };
};

// Only this participant's entry is written (field path), so members who press "ready" at the
// same moment cannot erase each other.
export const markParticipantReady = async (sessionId, groupId, participantId, individualData) => {
  try {
    const groupRef = enDoc('groups', groupId);
    await updateDoc(groupRef, {
      [`readyMembers.${participantId}`]: {
        ready: true,
        individualChoice: individualData.individualChoice,
        timestamp: serverTimestamp()
      },
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (error) {
    console.error('Error marking participant ready:', error);
    throw error;
  }
};

export const submitDecision = async (sessionId, groupId, decisionData) => {
  try {
    const groupRef = enDoc('groups', groupId);
    await updateDoc(groupRef, {
      groupDecision: {
        choice: decisionData.choice,
        submittedBy: decisionData.submittedBy,
        submittedById: decisionData.submittedById || null,
        timestamp: serverTimestamp()
      },
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (error) {
    console.error('Error submitting group decision:', error);
    throw error;
  }
};

export const approveGroupDecision = async (sessionId, groupId, participantId, approved) => {
  try {
    const groupRef = enDoc('groups', groupId);
    await updateDoc(groupRef, {
      [`approvals.${participantId}`]: approved,
      updatedAt: serverTimestamp()
    });
    const groupDoc = await getDoc(groupRef);
    if (!groupDoc.exists()) {
      throw new Error('Group not found');
    }
    const currentData = groupDoc.data();
    const approvals = currentData.approvals || {};
    const allMembers = currentData.members || [];
    const allApproved = allMembers.every(m => approvals[m.id] === true);
    if (allApproved) {
      await addDoc(enCol('decisions'), {
        sessionId,
        groupId,
        groupName: currentData.name,
        choice: currentData.groupDecision.choice,
        submittedBy: currentData.groupDecision.submittedBy,
        individualChoices: currentData.readyMembers,
        approvedAt: serverTimestamp()
      });
    }
    return { success: true };
  } catch (error) {
    console.error('Error approving decision:', error);
    throw error;
  }
};

export const getDecisions = (sessionId, callback) => {
  const q = query(enCol('decisions'), where('sessionId', '==', sessionId));
  return onSnapshot(q, (querySnapshot) => {
    const decisions = [];
    querySnapshot.forEach((docSnap) => {
      decisions.push({ id: docSnap.id, ...docSnap.data() });
    });
    decisions.sort(byField('approvedAt', -1));
    callback(decisions);
  }, (error) => {
    console.error('Error listening to decisions:', error);
    callback([]);
  });
};

export const checkSessionExists = async (sessionId) => {
  try {
    const sessionRef = enDoc('sessions', sessionId);
    const docSnap = await getDoc(sessionRef);
    return docSnap.exists();
  } catch (error) {
    console.error('Error checking session:', error);
    return false;
  }
};

// For testing only (npm run dev): ?testSession=ID makes the pages use that session instead of the
// active one, so tests never touch the class's session.
const testSessionId = () =>
  (import.meta.env.DEV && new URLSearchParams(window.location.search).get('testSession')) || null;

export const getActiveSession = async () => {
  try {
    const testId = testSessionId();
    if (testId) {
      const snap = await getDoc(enDoc('sessions', testId));
      return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    }
    const q = query(enCol('sessions'), where('status', '==', 'active'));
    const querySnapshot = await getDocs(q);
    if (!querySnapshot.empty) {
      const sessions = querySnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      sessions.sort(byField('createdAt', -1));
      return sessions[0];
    }
    return null;
  } catch (error) {
    console.error('Error getting active session:', error);
    return null;
  }
};

export const createNewActiveSession = async (sessionData) => {
  try {
    const q = query(
      enCol('sessions'),
      where('status', '==', 'active')
    );
    const querySnapshot = await getDocs(q);
    const updatePromises = [];
    querySnapshot.forEach((document) => {
      updatePromises.push(
        updateDoc(enDoc('sessions', document.id), {
          status: 'inactive',
          closedAt: serverTimestamp()
        })
      );
    });
    await Promise.all(updatePromises);
    const docRef = await addDoc(enCol('sessions'), {
      ...sessionData,
      createdAt: serverTimestamp(),
      status: 'active',
      currentStage: 'identity'
    });
    return { id: docRef.id, success: true };
  } catch (error) {
    console.error('Error creating new active session:', error);
    throw error;
  }
};

export const subscribeToSession = (sessionId, callbacks) => {
  const unsubscribers = [];
  if (callbacks.onSessionUpdate) {
    const unsubSession = getSession(sessionId, callbacks.onSessionUpdate);
    unsubscribers.push(unsubSession);
  }
  if (callbacks.onParticipantsUpdate) {
    const unsubParticipants = getParticipants(sessionId, callbacks.onParticipantsUpdate);
    unsubscribers.push(unsubParticipants);
  }
  if (callbacks.onGroupsUpdate) {
    const unsubGroups = getGroups(sessionId, callbacks.onGroupsUpdate);
    unsubscribers.push(unsubGroups);
  }
  if (callbacks.onDecisionsUpdate) {
    const unsubDecisions = getDecisions(sessionId, callbacks.onDecisionsUpdate);
    unsubscribers.push(unsubDecisions);
  }
  return () => {
    unsubscribers.forEach(unsubscribe => unsubscribe && unsubscribe());
  };
};

export const submitGroupRatings = async (sessionId, groupId, ratingsData) => {
  try {
    const groupRef = enDoc('groups', groupId);

    await updateDoc(groupRef, {
      ratings: ratingsData.ratings,
      ratingsSubmittedBy: ratingsData.submittedBy,
      ratingsSubmittedById: ratingsData.submittedById || null,
      ratingsSubmittedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    return { success: true };
  } catch (error) {
    console.error('Error submitting ratings:', error);
    throw error;
  }
};

export const deleteAllData = async () => {
  try {
    const collections = ['sessions', 'participants', 'groups', 'decisions'];

    for (const collectionName of collections) {
      const q = query(enCol(collectionName));
      const querySnapshot = await getDocs(q);

      const deletePromises = [];
      querySnapshot.forEach((document) => {
        deletePromises.push(deleteDoc(enDoc(collectionName, document.id)));
      });

      await Promise.all(deletePromises);
    }

    return { success: true };
  } catch (error) {
    console.error('Error deleting all data:', error);
    throw error;
  }
};

// The device remembers who registered on it, so a reload does not send the student back to registration.
const ME_KEY = 'hiddenProfileParticipantEn';
export const rememberMe = (me) => { try { localStorage.setItem(ME_KEY, JSON.stringify(me)); } catch (e) { /* ignore */ } };
export const loadMe = () => { try { return JSON.parse(localStorage.getItem(ME_KEY) || 'null'); } catch (e) { return null; } };
export const forgetMe = () => { try { localStorage.removeItem(ME_KEY); } catch (e) { /* ignore */ } };
