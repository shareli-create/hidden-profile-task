import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle, Circle, Users, UserCheck, Smartphone } from 'lucide-react';
import {
  subscribeToSession,
  markParticipantReady,
  submitDecision,
  submitGroupRatings,
  recorderOf,
  loadMe,
  rememberMe
} from '../firebase/database';
import { candidates } from '../data/candidates';

const candidateName = (id) => candidates.find(c => c.id === id)?.name || '';

// Page frame. Defined outside SessionTask so a re-render does not rebuild the page (that would
// interrupt dragging a slider or typing).
const Screen = ({ bg = 'from-blue-50 to-indigo-100', width = 'max-w-md', children }) => (
  <div className={`min-h-screen bg-gradient-to-br ${bg} p-6`} dir="ltr">
    <div className={`${width} mx-auto`}>
      <div className="bg-white rounded-lg shadow-lg p-8">{children}</div>
    </div>
  </div>
);

const SessionTask = () => {
  const { sessionId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  // Who is on this device: from the registration page, or remembered on the device (after a reload).
  const me = useMemo(() => {
    if (location.state?.participantId && location.state?.participantName) {
      return { sessionId, participantId: location.state.participantId, name: location.state.participantName };
    }
    const saved = loadMe();
    return saved && saved.sessionId === sessionId ? saved : null;
  }, [location.state, sessionId]);
  const participantId = me?.participantId;
  const participantName = me?.name;

  const [session, setSession] = useState(undefined);   // undefined = still loading
  const [groups, setGroups] = useState(null);           // null = still loading
  const [localStep, setLocalStep] = useState('group_assignment');
  const [selectedCandidate, setSelectedCandidate] = useState('');
  const [groupDecision, setGroupDecision] = useState('');
  const [infoRatings, setInfoRatings] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!me) {
      navigate('/participant');
      return;
    }
    rememberMe(me);
  }, [me, navigate]);

  useEffect(() => {
    if (!sessionId || !me) return;
    const unsubscribe = subscribeToSession(sessionId, {
      onSessionUpdate: (s) => setSession(s),
      onGroupsUpdate: (list) => setGroups(list)
    });
    return () => unsubscribe();
  }, [sessionId, me]);

  const myGroup = useMemo(
    () => (groups || []).find(g => g.members && g.members.some(m => m.id === participantId)) || null,
    [groups, participantId]
  );
  const recorder = recorderOf(myGroup);
  const isRecorder = !!recorder && recorder.id === participantId;
  const readyMembers = myGroup?.readyMembers || {};
  const myReady = readyMembers[participantId];

  // The stage is worked out from the saved data, so a reload or a late arrival lands in the right place.
  const stage = (() => {
    if (session === undefined || groups === null) return 'loading';
    if (!session) return 'no_session';
    if (session.currentStage !== 'task') return 'waiting';
    if (!myGroup) return 'unassigned';
    if (myGroup.ratings) return 'complete';
    if (myGroup.groupDecision) return isRecorder ? 'rate_information' : 'waiting_ratings';
    const allReady = myGroup.members.every(m => readyMembers[m.id]);
    if (allReady) return isRecorder ? 'group_decision_entry' : 'discussion';
    if (myReady) return 'waiting_for_others';
    return localStep;
  })();

  useEffect(() => { setError(''); }, [stage]);

  if (!me) return null;

  const getMyInfo = () => {
    if (!myGroup) return null;
    const myMemberIndex = myGroup.members.findIndex(m => m.id === participantId);
    const memberKey = `member${myMemberIndex % 3}`;
    return candidates.map(candidate => {
      const myUniqueInfo = candidate.unique_info[memberKey];
      return {
        ...candidate,
        my_info: [
          ...candidate.shared_info,
          ...(myUniqueInfo ? [myUniqueInfo] : [])
        ]
      };
    });
  };

  const getAllGroupInfoPieces = () => {
    const allPieces = [];
    candidates.forEach(candidate => {
      candidate.shared_info.forEach((info, idx) => {
        allPieces.push({ candidate: candidate.name, candidateId: candidate.id, text: info, id: `${candidate.id}_shared_${idx}`, type: 'shared' });
      });
      Object.entries(candidate.unique_info).forEach(([memberKey, info]) => {
        allPieces.push({ candidate: candidate.name, candidateId: candidate.id, text: info, id: `${candidate.id}_${memberKey}`, type: 'unique', memberKey });
      });
    });
    return allPieces;
  };

  const markReady = async () => {
    if (!selectedCandidate) {
      setError('Please choose a candidate before moving on to the discussion');
      return;
    }
    setLoading(true);
    try {
      await markParticipantReady(sessionId, myGroup.id, participantId, { individualChoice: selectedCandidate });
    } catch (error) {
      console.error('Error marking ready:', error);
      setError('Your choice was not saved. Check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const submitGroupDecisionHandler = async () => {
    if (!groupDecision) {
      setError('Please choose a candidate');
      return;
    }
    setLoading(true);
    try {
      await submitDecision(sessionId, myGroup.id, { choice: groupDecision, submittedBy: participantName, submittedById: participantId });
    } catch (error) {
      console.error('Error submitting decision:', error);
      setError('The decision was not saved. Check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const submitRatings = async () => {
    // A slider the group did not move still shows 5, so record it as 5.
    const allPieces = getAllGroupInfoPieces();
    const finalRatings = Object.fromEntries(allPieces.map(piece => [piece.id, infoRatings[piece.id] || 5]));
    setLoading(true);
    try {
      await submitGroupRatings(sessionId, myGroup.id, { ratings: finalRatings, submittedBy: participantName, submittedById: participantId });
    } catch (error) {
      console.error('Error submitting ratings:', error);
      setError('The ratings were not saved. Check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  // ---------- shared pieces (called as functions, not mounted as components) ----------
  const ErrorBox = () => error ? <div className="mb-4 p-3 bg-red-100 border border-red-400 text-red-700 rounded">{error}</div> : null;

  // Whose phone enters the group's decision and ratings.
  const RecorderNote = () => {
    if (!recorder) return null;
    return isRecorder ? (
      <div className="mb-6 p-4 bg-amber-50 border-2 border-amber-400 rounded-lg flex items-center gap-3">
        <Smartphone className="w-8 h-8 text-amber-600 flex-shrink-0" />
        <p className="font-semibold">Your phone is the group's phone: you will enter the group's joint decision and the information ratings on it.</p>
      </div>
    ) : (
      <div className="mb-6 p-4 bg-amber-50 border-2 border-amber-300 rounded-lg flex items-center gap-3">
        <Smartphone className="w-8 h-8 text-amber-600 flex-shrink-0" />
        <p>The joint decision and the information ratings will be entered on <strong>{recorder.name}</strong>'s phone.</p>
      </div>
    );
  };

  const MyInfoPanel = () => {
    const myInfo = getMyInfo();
    if (!myInfo) return null;
    return (
      <div className="border rounded-lg p-4 bg-blue-50">
        <h4 className="font-semibold mb-3 text-sm">Your information (for reference):</h4>
        <div className="space-y-3 max-h-96 overflow-y-auto">
          {myInfo.map(candidate => (
            <div key={candidate.id} className="bg-white rounded p-3 border">
              <h5 className="font-semibold text-sm mb-2">{candidate.name}</h5>
              <ul className="text-xs space-y-1">
                {candidate.my_info.map((info, idx) => (
                  <li key={idx} className="text-gray-700">• {info}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const MembersStatus = () => (
    <div className="p-4 bg-blue-50 rounded-lg mb-6">
      <h3 className="font-semibold mb-3 text-center">Who has finished choosing:</h3>
      <div className="space-y-2">
        {myGroup.members.map(member => (
          <div key={member.id} className="flex items-center justify-between bg-white p-3 rounded">
            <span>
              {member.name}{member.id === participantId && ' (you)'}
              {recorder && member.id === recorder.id && ' 📱'}
            </span>
            {readyMembers[member.id] ? (
              <CheckCircle className="w-5 h-5 text-green-600" />
            ) : (
              <div className="w-5 h-5 border-2 border-gray-300 rounded-full animate-pulse"></div>
            )}
          </div>
        ))}
      </div>
      <p className="text-sm text-gray-600 mt-3 text-center">
        {Object.keys(readyMembers).filter(id => myGroup.members.some(m => m.id === id)).length}/{myGroup.members.length} ready
      </p>
    </div>
  );

  // ---------- stages ----------
  if (stage === 'loading') {
    return (
      <Screen>
        <div className="text-center">
          <div className="animate-spin w-12 h-12 border-4 border-indigo-200 border-t-indigo-600 rounded-full mx-auto mb-6"></div>
          <p>Loading...</p>
        </div>
      </Screen>
    );
  }

  if (stage === 'no_session') {
    return (
      <Screen>
        <div className="text-center">
          <h2 className="text-xl font-semibold mb-4">This session no longer exists</h2>
          <button onClick={() => navigate('/participant')} className="bg-indigo-600 text-white px-6 py-2 rounded-lg">Back to registration</button>
        </div>
      </Screen>
    );
  }

  if (stage === 'waiting') {
    return (
      <Screen>
        <div className="text-center">
          <div className="mb-6 p-3 bg-green-50 border-2 border-green-300 rounded-lg text-green-800 font-semibold">
            ✅ You are registered as {participantName}
          </div>
          <div className="animate-spin w-12 h-12 border-4 border-indigo-200 border-t-indigo-600 rounded-full mx-auto mb-6"></div>
          <h2 className="text-xl font-semibold mb-2">Waiting for the instructor to start the task...</h2>
          <p className="text-gray-600">This screen updates by itself. No need to refresh.</p>
        </div>
      </Screen>
    );
  }

  if (stage === 'unassigned') {
    return (
      <Screen>
        <div className="text-center">
          <div className="mb-6 p-3 bg-green-50 border-2 border-green-300 rounded-lg text-green-800 font-semibold">
            ✅ You are registered as {participantName}
          </div>
          <Users className="w-12 h-12 mx-auto mb-4 text-indigo-500" />
          <h2 className="text-xl font-semibold mb-2">The task has already started and you are not in a group yet</h2>
          <p className="text-gray-600">The instructor will add you to a group. This screen updates by itself as soon as you are placed.</p>
        </div>
      </Screen>
    );
  }

  if (stage === 'group_assignment') {
    return (
      <Screen bg="from-purple-50 to-pink-100" width="max-w-2xl">
        <Users className="w-16 h-16 mx-auto mb-6 text-purple-600" />
        <h2 className="text-2xl font-bold text-center mb-6">Your Group</h2>

        <div className="mb-6 p-4 bg-purple-50 rounded-lg">
          <h3 className="text-lg font-semibold mb-4 text-center">{myGroup.name}</h3>
          <div className="space-y-3">
            {myGroup.members.map((member) => (
              <div key={member.id} className="bg-white p-3 rounded-lg flex items-center">
                <UserCheck className="w-5 h-5 text-purple-600 mr-3" />
                <span className={member.id === participantId ? 'font-bold' : ''}>
                  {member.name} {member.id === participantId && '(you)'}
                  {recorder && member.id === recorder.id && ' 📱 the group\'s phone'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {RecorderNote()}

        <div className="p-4 bg-yellow-50 rounded-lg mb-6">
          <h3 className="font-semibold mb-2">Task instructions:</h3>
          <ul className="text-sm text-gray-700 space-y-1">
            <li>• <strong>Sit together</strong> with your group members</li>
            <li>• Each of you will receive information about 3 candidates for a management position</li>
            <li>• Read the information <strong>on your own</strong> and choose a candidate individually</li>
            <li>• <strong>Do not take notes</strong> - only record your choice</li>
            <li>• Then <strong>discuss face to face</strong> and reach a group decision</li>
            <li>• The goal: identify the best candidate based on the available information</li>
          </ul>
        </div>

        <button
          onClick={() => setLocalStep('individual')}
          className="w-full bg-purple-600 text-white py-3 rounded-lg font-medium hover:bg-purple-700"
        >
          Continue to your information
        </button>
      </Screen>
    );
  }

  if (stage === 'individual') {
    const myInfo = getMyInfo();
    if (!myInfo) return null;
    return (
      <Screen width="max-w-4xl">
        <h2 className="text-2xl font-bold mb-6 text-center">Step 1: Individual Choice</h2>

        <div className="mb-6 p-4 bg-blue-50 rounded-lg">
          <p className="text-sm mb-2"><strong>Task:</strong> Identify the best candidate for a management position in the organization.</p>
          <p className="text-sm mb-2">Read the information about the three candidates and choose the one who seems best to you.</p>
          <p className="text-sm mb-2"><strong>Do not discuss</strong> with others yet. <strong>Do not take notes</strong> - just choose a candidate.</p>
          <p className="text-sm font-semibold text-blue-800">Afterwards you will discuss <strong>face to face</strong> and reach a joint decision.</p>
        </div>

        <div className="space-y-6 mb-8">
          {myInfo.map(candidate => (
            <div key={candidate.id} className="border-2 rounded-lg p-4" style={{ borderColor: selectedCandidate === candidate.id ? '#4f46e5' : '#e5e7eb' }}>
              <div className="flex items-center mb-4">
                <button onClick={() => setSelectedCandidate(candidate.id)} className="mr-3">
                  {selectedCandidate === candidate.id ? <CheckCircle className="w-7 h-7 text-green-600" /> : <Circle className="w-7 h-7 text-gray-400" />}
                </button>
                <h3 className="text-lg font-semibold">{candidate.name}</h3>
              </div>
              <ul className="ml-10 space-y-2">
                {candidate.my_info.map((info, idx) => (
                  <li key={idx} className="text-sm bg-gray-50 p-2 rounded">• {info}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {ErrorBox()}

        <div className="text-center">
          <button
            onClick={markReady}
            disabled={!selectedCandidate || loading}
            className="bg-indigo-600 text-white px-8 py-3 rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? 'Saving...' : 'Done - ready for the group discussion'}
          </button>
        </div>
      </Screen>
    );
  }

  if (stage === 'waiting_for_others') {
    return (
      <Screen bg="from-green-50 to-teal-100" width="max-w-3xl">
        <CheckCircle className="w-16 h-16 mx-auto mb-6 text-green-600" />
        <h2 className="text-2xl font-bold text-center mb-6">✅ Your choice was saved</h2>

        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          <p className="mb-2"><strong>Your individual choice:</strong> {candidateName(myReady?.individualChoice)}</p>
          <p className="text-sm text-gray-600">Waiting for the rest of your group. When everyone has finished, <strong>discuss together</strong> and reach a joint decision.</p>
        </div>

        {MembersStatus()}
        {RecorderNote()}
        {MyInfoPanel()}
      </Screen>
    );
  }

  if (stage === 'discussion') {
    return (
      <Screen bg="from-orange-50 to-yellow-100" width="max-w-3xl">
        <h2 className="text-2xl font-bold text-center mb-4">Step 2: Group Discussion</h2>
        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          ✅ Everyone in your group has chosen. <strong>Discuss face to face now</strong> and reach a joint decision.
        </div>
        {RecorderNote()}
        {MyInfoPanel()}
      </Screen>
    );
  }

  if (stage === 'group_decision_entry') {
    return (
      <Screen bg="from-orange-50 to-yellow-100" width="max-w-3xl">
        <h2 className="text-2xl font-bold text-center mb-6">Step 2: Group Decision</h2>

        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          ✅ Everyone in your group has chosen. Discuss face to face, and once you agree, enter the decision here.
        </div>
        {RecorderNote()}

        <div className="grid md:grid-cols-2 gap-6 mb-6">
          <div>
            <h3 className="font-semibold mb-4">What is the joint decision?</h3>
            {candidates.map(candidate => (
              <div
                key={candidate.id}
                className="border-2 rounded-lg p-3 mb-3 cursor-pointer hover:bg-gray-50"
                style={{ borderColor: groupDecision === candidate.id ? '#f97316' : '#e5e7eb' }}
                onClick={() => setGroupDecision(candidate.id)}
              >
                <div className="flex items-center">
                  {groupDecision === candidate.id ? <CheckCircle className="w-6 h-6 text-orange-600 mr-3" /> : <Circle className="w-6 h-6 text-gray-400 mr-3" />}
                  <span className="font-semibold">{candidate.name}</span>
                </div>
              </div>
            ))}
          </div>
          {MyInfoPanel()}
        </div>

        {ErrorBox()}

        <button
          onClick={submitGroupDecisionHandler}
          disabled={!groupDecision || loading}
          className="w-full bg-orange-600 text-white py-3 rounded-lg font-medium hover:bg-orange-700 disabled:opacity-50"
        >
          {loading ? 'Saving...' : 'Submit the group decision and continue to the ratings'}
        </button>
      </Screen>
    );
  }

  if (stage === 'waiting_ratings') {
    return (
      <Screen bg="from-violet-50 to-purple-100" width="max-w-3xl">
        <h2 className="text-2xl font-bold text-center mb-4">Step 3: Rating the Information</h2>
        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          ✅ The group decision was saved: <strong>{candidateName(myGroup.groupDecision.choice)}</strong>
          {myGroup.groupDecision.submittedBy && <> (entered by {myGroup.groupDecision.submittedBy})</>}
        </div>
        <div className="mb-6 p-4 bg-purple-50 rounded-lg text-center">
          Now the group rates how much each piece of information influenced the decision. <strong>Share your view</strong> – the ratings will be entered on <strong>{recorder?.name}</strong>'s phone.
        </div>
        {MyInfoPanel()}
      </Screen>
    );
  }

  if (stage === 'rate_information') {
    const allInfo = getAllGroupInfoPieces();
    return (
      <Screen bg="from-violet-50 to-purple-100" width="max-w-5xl">
        <h2 className="text-2xl font-bold text-center mb-6">Step 3: Rate the Importance of the Information</h2>

        <div className="mb-4 p-3 bg-green-50 rounded-lg text-center">
          ✅ The group decision was saved: <strong>{candidateName(myGroup.groupDecision.choice)}</strong>
        </div>
        {RecorderNote()}

        <div className="mb-6 p-4 bg-purple-50 rounded-lg">
          <p className="text-sm mb-2">Below is <strong>all the information</strong> that was available to your group (divided among the members).</p>
          <p className="text-sm font-semibold">Rate <strong>together</strong> how much each piece of information influenced your group's decision.</p>
        </div>

        <div className="space-y-4 max-h-[60vh] overflow-y-auto mb-6 p-2">
          {allInfo.map((piece) => (
            <div key={piece.id} className="border rounded-lg p-4 bg-gray-50">
              <p className="text-xs font-semibold text-gray-600 mb-1">{piece.candidate}</p>
              <p className="text-sm mb-3 font-medium">{piece.text}</p>
              <div>
                <label className="block text-xs font-medium mb-2">How much did this piece of information influence the decision? (1 = not at all, 10 = very much)</label>
                <input
                  type="range"
                  min="1"
                  max="10"
                  value={infoRatings[piece.id] || 5}
                  onChange={(e) => setInfoRatings(prev => ({ ...prev, [piece.id]: parseInt(e.target.value) }))}
                  className="w-full"
                />
                <div className="text-center text-sm font-semibold text-gray-700">{infoRatings[piece.id] || 5}</div>
              </div>
            </div>
          ))}
        </div>

        {ErrorBox()}

        <button
          onClick={submitRatings}
          disabled={loading}
          className="w-full bg-green-600 text-white py-3 rounded-lg font-medium hover:bg-green-700 disabled:opacity-50"
        >
          {loading ? 'Saving...' : 'Submit ratings and finish'}
        </button>
      </Screen>
    );
  }

  if (stage === 'complete') {
    return (
      <Screen bg="from-emerald-50 to-cyan-100">
        <div className="text-center">
          <CheckCircle className="w-16 h-16 mx-auto mb-6 text-emerald-600" />
          <h2 className="text-2xl font-bold mb-4">✅ Your group has finished – thank you!</h2>
          <p className="mb-2">Group decision: <strong>{candidateName(myGroup.groupDecision?.choice)}</strong></p>
          {myGroup.ratingsSubmittedBy && <p className="text-sm text-gray-600 mb-4">The ratings were sent from {myGroup.ratingsSubmittedBy}'s phone.</p>}
          <p className="text-gray-600">The instructor will now present the analysis of the results.</p>
        </div>
      </Screen>
    );
  }

  return null;
};

export default SessionTask;
