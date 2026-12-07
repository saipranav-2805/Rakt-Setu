import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, demoAPI, setDemoSession } from '../services/api';

/** Starts a simulated demo session on the server and opens the step-by-step demo page. */
export function useLaunchDemo(onStarted?: () => void) {
  const navigate = useNavigate();
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState('');

  const launch = useCallback(async () => {
    if (launching) return;
    setLaunching(true);
    setError('');
    try {
      const res = await demoAPI.createSession();
      if (res.data?.success && res.data.scenarioId && res.data.accessToken) {
        setDemoSession(res.data.scenarioId, res.data.accessToken);
        onStarted?.();
        navigate(`/demo/${res.data.scenarioId}`);
      } else {
        setError('The demo is unavailable right now. Try again in a minute.');
      }
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'The demo is unavailable right now. Try again in a minute.');
    } finally {
      setLaunching(false);
    }
  }, [launching, navigate, onStarted]);

  return { launch, launching, error, clearError: () => setError('') };
}
