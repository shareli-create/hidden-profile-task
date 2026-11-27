import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, Users, CheckCircle, BarChart3, Trash2, Smartphone, UserPlus, PlusCircle } from 'lucide-react';
import {
  createNewActiveSession,
  getActiveSession,
  createGroups,
  updateSessionStage,
  subscribeToSession,
  deleteAllData,
  assignToGroups,
  setGroupRecorder,
  recorderOf
} from '../firebase/database';
import { candidates } from '../data/candidates';

const candidateName = (id) => candidates.find(c => c.id === id)?.name || '';

// Where a group is in the task.
const groupProgress = (g) => {
  const members = g.members || [];
  const ready = members.filter(m => g.readyMembers && g.readyMembers[m.id]).length;
  if (g.ratings) return { label: 'Finished ✓', color: 'bg-emerald-100 text-emerald-800 border-emerald-300' };
  if (g.groupDecision) return { label: 'Decision sent – rating the information', color: 'bg-violet-100 text-violet-800 border-violet-300' };
  if (members.length > 0 && ready === members.length) return { label: 'Group discussion – waiting for the decision', color: 'bg-orange-100 text-orange-800 border-orange-300' };
  return { label: `Individual choice (${ready}/${members.length} done)`, color: 'bg-blue-100 text-blue-800 border-blue-300' };
};

const ErrorDisplay = ({ message, onClose }) => {
  if (!message) return null;
  return (
    <div className="fixed top-4 left-1/2 transform -translate-x-1/2 bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded z-50">
      <div className="flex items-center justify-between">
        <span>{message}</span>
        <button onClick={onClose} className="ml-4 text-red-700 hover:text-red-900">×</button>
      </div>
    </div>
  );
};

const InstructorPortal = () => {
  const [checking, setChecking] = useState(true);
  const [sessionId, setSessionId] = useState('');
  const [session, setSession] = useState(undefined);   // undefined = loading, null = gone
  const [participants, setParticipants] = useState([]);
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    checkActiveSession();
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    const unsubscribe = subscribeToSession(sessionId, {
      onSessionUpdate: (s) => setSession(s),
      onParticipantsUpdate: (list) => setParticipants(list),
      onGroupsUpdate: (list) => setGroups(list)
    });
    return () => unsubscribe();
  }, [sessionId]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const checkActiveSession = async () => {
    try {
      const activeSession = await getActiveSession();
      if (activeSession) setSessionId(activeSession.id);
    } catch (error) {
      console.error('Error checking active session:', error);
    } finally {
      setChecking(false);
    }
  };

  const createNewSession = async () => {
    if (sessionId && !confirm('Create a new session? The current session will be closed and participants will need to register again.')) return;
    setLoading(true);
    setError('');
    try {
      const result = await createNewActiveSession({
        name: `Hidden Profile Task - ${new Date().toLocaleDateString('en-US')}`,
        createdBy: 'instructor'
      });
      if (result.success) {
        setParticipants([]);
        setGroups([]);
        setSession(undefined);
        setSessionId(result.id);
        setNotice('✅ A new session was created. Share the link with the participants.');
      }
    } catch (error) {
      console.error('Error creating session:', error);
      setError('Error creating the session. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAll = async () => {
    if (!confirm('This will permanently delete all data from the server! Continue?')) return;
    setLoading(true);
    setError('');
    try {
      await deleteAllData();
      setSessionId('');
      setSession(undefined);
      setParticipants([]);
      setGroups([]);
    } catch (error) {
      console.error('Error deleting all data:', error);
      setError('Error deleting the data. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const startTask = async () => {
    if (participants.length < 3) {
      setError('At least 3 participants are needed to start the task');
      return;
    }
    setLoading(true);
    setError('');
    try {
      // Never create a second set of groups (e.g. after a double click or a reload).
      if (groups.length === 0) {
        const shuffled = [...participants].sort(() => Math.random() - 0.5);
        const newGroups = [];
        let groupNumber = 1;
        for (let i = 0; i < shuffled.length; i += 3) {
          const chunk = shuffled.slice(i, i + 3);
          if (chunk.length === 3 || newGroups.length === 0) {
            newGroups.push({
              name: `Group ${groupNumber}`,
              groupKey: `group${groupNumber}`,
              members: chunk.map(p => ({ id: p.id, name: p.name }))
            });
            groupNumber++;
          } else {
            // 1-2 left over: they join the last group, so nobody is left out.
            newGroups[newGroups.length - 1].members.push(...chunk.map(p => ({ id: p.id, name: p.name })));
          }
        }
        await createGroups(sessionId, newGroups);
      }
      await updateSessionStage(sessionId, 'task');
      setNotice('✅ The task has started. Every participant now sees their group.');
    } catch (error) {
      console.error('Error starting task:', error);
      setError('Error starting the task. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const assignedIds = new Set(groups.flatMap(g => (g.members || []).map(m => m.id)));
  const unassigned = participants.filter(p => !assignedIds.has(p.id));

  const assignUnassigned = async () => {
    if (unassigned.length === 0 || groups.length === 0) return;
    setLoading(true);
    setError('');
    try {
      await assignToGroups(groups, unassigned);
      setNotice(`✅ ${unassigned.length} participant(s) were added to groups.`);
    } catch (error) {
      console.error('Error assigning participants:', error);
      setError('Error adding the participants to groups. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const changeRecorder = async (group, member) => {
    try {
      await setGroupRecorder(group.id, member.id);
      setNotice(`✅ ${member.name}'s phone is now ${group.name}'s phone.`);
    } catch (error) {
      console.error('Error changing recorder:', error);
      setError('Error changing the phone. Please try again.');
    }
  };

  const participantUrl = `${window.location.origin}/participant`;

  const Notice = () => notice ? (
    <div className="fixed top-4 left-1/2 transform -translate-x-1/2 bg-green-100 border border-green-400 text-green-800 px-4 py-3 rounded z-50 font-medium">
      {notice}
    </div>
  ) : null;

  const LinkBox = () => (
    <div className="bg-blue-50 p-4 rounded-lg mb-6">
      <h3 className="font-semibold mb-2">Participant link:</h3>
      <div className="flex items-center gap-2">
        <input type="text" value={participantUrl} readOnly className="flex-1 p-3 bg-white border rounded text-center font-medium" />
        <button
          onClick={() => { navigator.clipboard.writeText(participantUrl); setNotice('✅ Link copied'); }}
          className="bg-blue-600 text-white px-4 py-3 rounded hover:bg-blue-700"
        >
          Copy
        </button>
      </div>
    </div>
  );

  const BottomButtons = () => (
    <div className="flex flex-wrap gap-4 justify-center mt-8">
      <button onClick={() => navigate(`/instructor/session/${sessionId}`)} className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700">
        <BarChart3 className="w-4 h-4 inline mr-2" />
        View results
      </button>
      <button onClick={createNewSession} disabled={loading} className="bg-gray-600 text-white px-6 py-2 rounded-lg hover:bg-gray-700 disabled:opacity-50">
        <PlusCircle className="w-4 h-4 inline mr-2" />
        New session
      </button>
      <button onClick={handleDeleteAll} disabled={loading} className="bg-red-600 text-white px-6 py-2 rounded-lg hover:bg-red-700 disabled:opacity-50">
        <Trash2 className="w-4 h-4 inline mr-2" />
        {loading ? 'Deleting...' : 'Delete everything from the server'}
      </button>
    </div>
  );

  if (checking || (sessionId && session === undefined)) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-green-50 to-blue-100 p-6 flex items-center justify-center" dir="ltr">
        <div className="animate-spin w-12 h-12 border-4 border-green-200 border-t-green-600 rounded-full"></div>
      </div>
    );
  }

  // ---------- no session yet ----------
  if (!sessionId || session === null) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-green-50 to-blue-100 p-6" dir="ltr">
        <ErrorDisplay message={error} onClose={() => setError('')} />
        <Notice />
        <div className="max-w-4xl mx-auto">
          <div className="bg-white rounded-lg shadow-lg p-8">
            <h1 className="text-3xl font-bold text-center mb-8 text-green-800">Instructor Portal - Hidden Profile Task</h1>
            <div className="text-center mb-8">
              <Eye className="w-24 h-24 mx-auto mb-6 text-green-600" />
              <p className="text-gray-600 mb-6">Welcome to the instructor portal. Start a new session to begin.</p>
              <button
                onClick={createNewSession}
                disabled={loading}
                className="bg-green-600 text-white px-8 py-4 text-lg rounded-lg font-medium hover:bg-green-700 disabled:opacity-50"
              >
                {loading ? 'Creating session...' : 'Start a new session'}
              </button>
            </div>
            <div className="p-4 bg-yellow-50 rounded-lg">
              <h3 className="font-semibold mb-2">Instructions:</h3>
              <ul className="text-sm text-gray-700 space-y-1">
                <li>• Start a new session</li>
                <li>• Share this link with the participants: <code className="bg-white px-2 py-1 rounded">{participantUrl}</code></li>
                <li>• Wait for all participants to join</li>
                <li>• Start the task</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------- registration ----------
  if (session.currentStage !== 'task') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-green-50 to-blue-100 p-6" dir="ltr">
        <ErrorDisplay message={error} onClose={() => setError('')} />
        <Notice />
        <div className="max-w-4xl mx-auto">
          <div className="bg-white rounded-lg shadow-lg p-8">
            <h2 className="text-2xl font-bold text-center mb-2">Step 1: Participant Registration</h2>
            <p className="text-center text-gray-600 mb-6">When everyone has registered, click "Start task". Groups of 3 are formed (anyone left over joins the last group).</p>

            <LinkBox />

            <div className="mb-6">
              <h3 className="text-lg font-semibold mb-4">Registered participants ({participants.length}):</h3>
              <div className="grid sm:grid-cols-2 gap-2 max-h-80 overflow-y-auto">
                {participants.length === 0 ? (
                  <div className="text-center py-8 sm:col-span-2">
                    <Users className="w-12 h-12 mx-auto mb-4 text-gray-400" />
                    <div className="animate-pulse text-gray-500">Waiting for participants...</div>
                  </div>
                ) : (
                  participants.map((participant, idx) => (
                    <div key={participant.id || idx} className="bg-gray-50 p-3 rounded-lg flex items-center">
                      <CheckCircle className="w-5 h-5 text-green-600 mr-3" />
                      <span className="font-medium">{participant.name}</span>
                      <span className="ml-auto text-xs text-gray-500">
                        {participant.joinedAt && new Date(participant.joinedAt.toDate()).toLocaleTimeString('en-US')}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="text-center">
              <button
                onClick={startTask}
                disabled={participants.length < 3 || loading}
                className="bg-green-600 text-white px-8 py-3 rounded-lg font-medium text-lg hover:bg-green-700 disabled:opacity-50"
              >
                {loading ? 'Starting...' : `Start task (${participants.length} participants)`}
              </button>
              {participants.length < 3 && <p className="text-sm text-red-600 mt-2">At least 3 participants are needed to start the task</p>}
            </div>

            <BottomButtons />
          </div>
        </div>
      </div>
    );
  }

  // ---------- task running: live group view ----------
  const doneCount = groups.filter(g => g.ratings).length;

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-blue-100 p-6" dir="ltr">
      <ErrorDisplay message={error} onClose={() => setError('')} />
      <Notice />
      <div className="max-w-6xl mx-auto">
        <div className="bg-white rounded-lg shadow-lg p-8">
          <h2 className="text-2xl font-bold text-center mb-2">Task running – groups and progress</h2>
          <p className="text-center text-gray-600 mb-6">
            {participants.length} registered · {assignedIds.size} in groups · {groups.length} groups · {doneCount}/{groups.length} groups finished
          </p>

          {unassigned.length > 0 && (
            <div className="mb-6 p-4 bg-red-50 border-2 border-red-300 rounded-lg">
              <h3 className="font-bold text-red-800 mb-2 flex items-center">
                <UserPlus className="w-5 h-5 mr-2" />
                {unassigned.length} participant(s) registered but not in a group yet:
              </h3>
              <p className="mb-3">{unassigned.map(p => p.name).join(', ')}</p>
              <button
                onClick={assignUnassigned}
                disabled={loading}
                className="bg-red-600 text-white px-6 py-2 rounded-lg font-medium hover:bg-red-700 disabled:opacity-50"
              >
                {loading ? 'Adding...' : 'Add them to the smallest groups'}
              </button>
            </div>
          )}

          <div className="mb-4 p-3 bg-amber-50 border border-amber-300 rounded-lg text-sm flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-amber-600 flex-shrink-0" />
            <span>📱 marks the group's phone: the joint decision and the ratings are entered on it. If that phone is not available, click "Use this phone" next to another member.</span>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {groups.map(group => {
              const progress = groupProgress(group);
              const recorder = recorderOf(group);
              return (
                <div key={group.id} className="border-2 rounded-lg p-4 bg-gray-50">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xl font-bold">{group.name}</h3>
                    <span className="text-sm text-gray-500">{(group.members || []).length} members</span>
                  </div>
                  <div className={`mb-3 px-3 py-1 rounded-full border text-sm font-semibold text-center ${progress.color}`}>
                    {progress.label}
                  </div>
                  <div className="space-y-2">
                    {(group.members || []).map(member => {
                      const isRec = recorder && member.id === recorder.id;
                      const ready = group.readyMembers && group.readyMembers[member.id];
                      return (
                        <div key={member.id} className={`p-2 rounded flex items-center gap-2 ${isRec ? 'bg-amber-100 border border-amber-300' : 'bg-white'}`}>
                          {ready ? <CheckCircle className="w-5 h-5 text-green-600" /> : <div className="w-5 h-5 border-2 border-gray-300 rounded-full" />}
                          <span className="font-medium">{member.name}</span>
                          {isRec && <span className="text-sm font-semibold text-amber-800">📱 the group's phone</span>}
                          {!isRec && !group.ratings && (
                            <button onClick={() => changeRecorder(group, member)} className="ml-auto text-xs text-blue-600 underline">
                              Use this phone
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {group.groupDecision && (
                    <p className="mt-3 text-sm">
                      <strong>Decision:</strong> {candidateName(group.groupDecision.choice)}
                      {group.groupDecision.submittedBy && <span className="text-gray-600"> (from {group.groupDecision.submittedBy}'s phone)</span>}
                    </p>
                  )}
                  {group.ratings && group.ratingsSubmittedBy && (
                    <p className="text-sm text-gray-600">Ratings sent from {group.ratingsSubmittedBy}'s phone</p>
                  )}
                </div>
              );
            })}
          </div>

          <LinkBox />
          <BottomButtons />
        </div>
      </div>
    </div>
  );
};

export default InstructorPortal;
