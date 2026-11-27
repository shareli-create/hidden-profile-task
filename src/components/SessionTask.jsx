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
  <div className={`min-h-screen bg-gradient-to-br ${bg} p-6`} dir="rtl">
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
      setError('נדרש לבחור מועמד לפני המעבר לדיון');
      return;
    }
    setLoading(true);
    try {
      await markParticipantReady(sessionId, myGroup.id, participantId, { individualChoice: selectedCandidate });
    } catch (error) {
      console.error('Error marking ready:', error);
      setError('הבחירה לא נשמרה. בדקו את החיבור לאינטרנט ונסו שוב.');
    } finally {
      setLoading(false);
    }
  };

  const submitGroupDecisionHandler = async () => {
    if (!groupDecision) {
      setError('נדרש לבחור מועמד');
      return;
    }
    setLoading(true);
    try {
      await submitDecision(sessionId, myGroup.id, { choice: groupDecision, submittedBy: participantName, submittedById: participantId });
    } catch (error) {
      console.error('Error submitting decision:', error);
      setError('ההחלטה לא נשמרה. בדקו את החיבור לאינטרנט ונסו שוב.');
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
      setError('הדירוגים לא נשמרו. בדקו את החיבור לאינטרנט ונסו שוב.');
    } finally {
      setLoading(false);
    }
  };

  // ---------- shared pieces ----------
  const ErrorBox = () => error ? <div className="mb-4 p-3 bg-red-100 border border-red-400 text-red-700 rounded">{error}</div> : null;

  // Whose phone enters the group's decision and ratings.
  const RecorderNote = () => {
    if (!recorder) return null;
    return isRecorder ? (
      <div className="mb-6 p-4 bg-amber-50 border-2 border-amber-400 rounded-lg flex items-center gap-3">
        <Smartphone className="w-8 h-8 text-amber-600 flex-shrink-0" />
        <p className="font-semibold">הטלפון שלך הוא הטלפון של הקבוצה: בו תזינו את ההחלטה המשותפת ואת דירוג המידע.</p>
      </div>
    ) : (
      <div className="mb-6 p-4 bg-amber-50 border-2 border-amber-300 rounded-lg flex items-center gap-3">
        <Smartphone className="w-8 h-8 text-amber-600 flex-shrink-0" />
        <p>ההחלטה המשותפת ודירוג המידע יוזנו בטלפון של <strong>{recorder.name}</strong>.</p>
      </div>
    );
  };

  const MyInfoPanel = () => {
    const myInfo = getMyInfo();
    if (!myInfo) return null;
    return (
      <div className="border rounded-lg p-4 bg-blue-50">
        <h4 className="font-semibold mb-3 text-sm">המידע שלך (לזיכרון):</h4>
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
      <h3 className="font-semibold mb-3 text-center">מי סיים לבחור:</h3>
      <div className="space-y-2">
        {myGroup.members.map(member => (
          <div key={member.id} className="flex items-center justify-between bg-white p-3 rounded">
            <span>
              {member.name}{member.id === participantId && ' (את/ה)'}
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
        {Object.keys(readyMembers).filter(id => myGroup.members.some(m => m.id === id)).length}/{myGroup.members.length} מוכנים
      </p>
    </div>
  );

  // ---------- stages ----------
  if (stage === 'loading') {
    return (
      <Screen>
        <div className="text-center">
          <div className="animate-spin w-12 h-12 border-4 border-indigo-200 border-t-indigo-600 rounded-full mx-auto mb-6"></div>
          <p>טוען...</p>
        </div>
      </Screen>
    );
  }

  if (stage === 'no_session') {
    return (
      <Screen>
        <div className="text-center">
          <h2 className="text-xl font-semibold mb-4">המפגש הזה כבר לא קיים</h2>
          <button onClick={() => navigate('/participant')} className="bg-indigo-600 text-white px-6 py-2 rounded-lg">חזרה להרשמה</button>
        </div>
      </Screen>
    );
  }

  if (stage === 'waiting') {
    return (
      <Screen>
        <div className="text-center">
          <div className="mb-6 p-3 bg-green-50 border-2 border-green-300 rounded-lg text-green-800 font-semibold">
            ✅ נרשמת בשם {participantName}
          </div>
          <div className="animate-spin w-12 h-12 border-4 border-indigo-200 border-t-indigo-600 rounded-full mx-auto mb-6"></div>
          <h2 className="text-xl font-semibold mb-2">ממתין שהמרצה יתחיל את המשימה...</h2>
          <p className="text-gray-600">המסך יתעדכן לבד. אין צורך לרענן.</p>
        </div>
      </Screen>
    );
  }

  if (stage === 'unassigned') {
    return (
      <Screen>
        <div className="text-center">
          <div className="mb-6 p-3 bg-green-50 border-2 border-green-300 rounded-lg text-green-800 font-semibold">
            ✅ נרשמת בשם {participantName}
          </div>
          <Users className="w-12 h-12 mx-auto mb-4 text-indigo-500" />
          <h2 className="text-xl font-semibold mb-2">המשימה כבר התחילה, ועדיין לא שובצת לקבוצה</h2>
          <p className="text-gray-600">המרצה יוסיף אותך לקבוצה. המסך יתעדכן לבד ברגע שתשובץ/י.</p>
        </div>
      </Screen>
    );
  }

  if (stage === 'group_assignment') {
    return (
      <Screen bg="from-purple-50 to-pink-100" width="max-w-2xl">
        <Users className="w-16 h-16 mx-auto mb-6 text-purple-600" />
        <h2 className="text-2xl font-bold text-center mb-6">הקבוצה שלך</h2>

        <div className="mb-6 p-4 bg-purple-50 rounded-lg">
          <h3 className="text-lg font-semibold mb-4 text-center">{myGroup.name}</h3>
          <div className="space-y-3">
            {myGroup.members.map((member) => (
              <div key={member.id} className="bg-white p-3 rounded-lg flex items-center">
                <UserCheck className="w-5 h-5 text-purple-600 ml-3" />
                <span className={member.id === participantId ? 'font-bold' : ''}>
                  {member.name} {member.id === participantId && '(את/ה)'}
                  {recorder && member.id === recorder.id && ' 📱 הטלפון של הקבוצה'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {RecorderNote()}

        <div className="p-4 bg-yellow-50 rounded-lg mb-6">
          <h3 className="font-semibold mb-2">הוראות המשימה:</h3>
          <ul className="text-sm text-gray-700 space-y-1">
            <li>• <strong>התיישבו יחד</strong> עם חברי הקבוצה</li>
            <li>• כל אחד יקבל מידע על 3 מועמדים למשרת ניהול</li>
            <li>• קראו <strong>לבד</strong> את המידע ובחרו מועמד באופן אישי</li>
            <li>• <strong>אל תרשמו הערות</strong> - רק את הבחירה שלכם</li>
            <li>• לאחר מכן <strong>דנו פנים אל פנים</strong> והגיעו להחלטה קבוצתית</li>
            <li>• המטרה: לזהות את המועמד הטוב ביותר על בסיס המידע הזמין</li>
          </ul>
        </div>

        <button
          onClick={() => setLocalStep('individual')}
          className="w-full bg-purple-600 text-white py-3 rounded-lg font-medium hover:bg-purple-700"
        >
          המשך לקריאת המידע האישי
        </button>
      </Screen>
    );
  }

  if (stage === 'individual') {
    const myInfo = getMyInfo();
    if (!myInfo) return null;
    return (
      <Screen width="max-w-4xl">
        <h2 className="text-2xl font-bold mb-6 text-center">שלב 1: בחירה אישית</h2>

        <div className="mb-6 p-4 bg-blue-50 rounded-lg">
          <p className="text-sm mb-2"><strong>משימה:</strong> זהה את המועמד הטוב ביותר למשרת ניהול בארגון.</p>
          <p className="text-sm mb-2">קרא את המידע על שלושת המועמדים ובחר את המועמד שנראה לך הטוב ביותר.</p>
          <p className="text-sm mb-2"><strong>אל תדון</strong> עם אחרים כעת. <strong>אל תרשום הערות</strong> - רק בחר מועמד.</p>
          <p className="text-sm font-semibold text-blue-800">לאחר מכן תדונו <strong>פנים אל פנים</strong> ותגיעו להחלטה משותפת.</p>
        </div>

        <div className="space-y-6 mb-8">
          {myInfo.map(candidate => (
            <div key={candidate.id} className="border-2 rounded-lg p-4" style={{ borderColor: selectedCandidate === candidate.id ? '#4f46e5' : '#e5e7eb' }}>
              <div className="flex items-center mb-4">
                <button onClick={() => setSelectedCandidate(candidate.id)} className="ml-3">
                  {selectedCandidate === candidate.id ? <CheckCircle className="w-7 h-7 text-green-600" /> : <Circle className="w-7 h-7 text-gray-400" />}
                </button>
                <h3 className="text-lg font-semibold">{candidate.name}</h3>
              </div>
              <ul className="mr-10 space-y-2">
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
            {loading ? 'שומר...' : 'סיימתי - מוכן לדיון קבוצתי'}
          </button>
        </div>
      </Screen>
    );
  }

  if (stage === 'waiting_for_others') {
    return (
      <Screen bg="from-green-50 to-teal-100" width="max-w-3xl">
        <CheckCircle className="w-16 h-16 mx-auto mb-6 text-green-600" />
        <h2 className="text-2xl font-bold text-center mb-6">✅ הבחירה שלך נשמרה</h2>

        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          <p className="mb-2"><strong>הבחירה האישית שלך:</strong> {candidateName(myReady?.individualChoice)}</p>
          <p className="text-sm text-gray-600">ממתינים לשאר חברי הקבוצה. כשכולם יסיימו, <strong>דנו ביחד</strong> והגיעו להחלטה משותפת.</p>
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
        <h2 className="text-2xl font-bold text-center mb-4">שלב 2: דיון קבוצתי</h2>
        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          ✅ כל חברי הקבוצה סיימו לבחור. <strong>דנו עכשיו פנים אל פנים</strong> והגיעו להחלטה משותפת.
        </div>
        {RecorderNote()}
        {MyInfoPanel()}
      </Screen>
    );
  }

  if (stage === 'group_decision_entry') {
    return (
      <Screen bg="from-orange-50 to-yellow-100" width="max-w-3xl">
        <h2 className="text-2xl font-bold text-center mb-6">שלב 2: החלטת הקבוצה</h2>

        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          ✅ כל חברי הקבוצה סיימו לבחור. דנו פנים אל פנים, ואחרי שהגעתם להחלטה הזינו אותה כאן.
        </div>
        {RecorderNote()}

        <div className="grid md:grid-cols-2 gap-6 mb-6">
          <div>
            <h3 className="font-semibold mb-4">מהי ההחלטה המשותפת?</h3>
            {candidates.map(candidate => (
              <div
                key={candidate.id}
                className="border-2 rounded-lg p-3 mb-3 cursor-pointer hover:bg-gray-50"
                style={{ borderColor: groupDecision === candidate.id ? '#f97316' : '#e5e7eb' }}
                onClick={() => setGroupDecision(candidate.id)}
              >
                <div className="flex items-center">
                  {groupDecision === candidate.id ? <CheckCircle className="w-6 h-6 text-orange-600 ml-3" /> : <Circle className="w-6 h-6 text-gray-400 ml-3" />}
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
          {loading ? 'שומר...' : 'שלח את החלטת הקבוצה והמשך לדירוג המידע'}
        </button>
      </Screen>
    );
  }

  if (stage === 'waiting_ratings') {
    return (
      <Screen bg="from-violet-50 to-purple-100" width="max-w-3xl">
        <h2 className="text-2xl font-bold text-center mb-4">שלב 3: דירוג המידע</h2>
        <div className="mb-6 p-4 bg-green-50 rounded-lg text-center">
          ✅ החלטת הקבוצה נשמרה: <strong>{candidateName(myGroup.groupDecision.choice)}</strong>
          {myGroup.groupDecision.submittedBy && <> (הוזנה ע"י {myGroup.groupDecision.submittedBy})</>}
        </div>
        <div className="mb-6 p-4 bg-purple-50 rounded-lg text-center">
          עכשיו הקבוצה מדרגת עד כמה כל פיסת מידע השפיעה על ההחלטה. <strong>שתפו את דעתכם</strong> – הדירוגים יוזנו בטלפון של <strong>{recorder?.name}</strong>.
        </div>
        {MyInfoPanel()}
      </Screen>
    );
  }

  if (stage === 'rate_information') {
    const allInfo = getAllGroupInfoPieces();
    return (
      <Screen bg="from-violet-50 to-purple-100" width="max-w-5xl">
        <h2 className="text-2xl font-bold text-center mb-6">שלב 3: דרגו את חשיבות המידע</h2>

        <div className="mb-4 p-3 bg-green-50 rounded-lg text-center">
          ✅ החלטת הקבוצה נשמרה: <strong>{candidateName(myGroup.groupDecision.choice)}</strong>
        </div>
        {RecorderNote()}

        <div className="mb-6 p-4 bg-purple-50 rounded-lg">
          <p className="text-sm mb-2">להלן <strong>כל המידע</strong> שהיה זמין לקבוצה שלכם (מחולק בין החברים).</p>
          <p className="text-sm font-semibold">דרגו <strong>יחד</strong> עד כמה כל פיסת מידע השפיעה על ההחלטה הקבוצתית שלכם.</p>
        </div>

        <div className="space-y-4 max-h-[60vh] overflow-y-auto mb-6 p-2">
          {allInfo.map((piece) => (
            <div key={piece.id} className="border rounded-lg p-4 bg-gray-50">
              <p className="text-xs font-semibold text-gray-600 mb-1">{piece.candidate}</p>
              <p className="text-sm mb-3 font-medium">{piece.text}</p>
              <div>
                <label className="block text-xs font-medium mb-2">עד כמה פיסת מידע זו השפיעה על ההחלטה? (1 = לא השפיעה, 10 = השפיעה מאוד)</label>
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
          {loading ? 'שומר...' : 'שלח דירוגים וסיים'}
        </button>
      </Screen>
    );
  }

  if (stage === 'complete') {
    return (
      <Screen bg="from-emerald-50 to-cyan-100">
        <div className="text-center">
          <CheckCircle className="w-16 h-16 mx-auto mb-6 text-emerald-600" />
          <h2 className="text-2xl font-bold mb-4">✅ הקבוצה סיימה – תודה!</h2>
          <p className="mb-2">החלטת הקבוצה: <strong>{candidateName(myGroup.groupDecision?.choice)}</strong></p>
          {myGroup.ratingsSubmittedBy && <p className="text-sm text-gray-600 mb-4">הדירוגים נשלחו מהטלפון של {myGroup.ratingsSubmittedBy}.</p>}
          <p className="text-gray-600">המרצה יציג כעת את ניתוח התוצאות.</p>
        </div>
      </Screen>
    );
  }

  return null;
};

export default SessionTask;
