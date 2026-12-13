import { useEffect, useState } from 'react';
import { cached, events, localList, localRow, queued, syncState } from './db.js';

export function useRevision(event = 'update') {
  const [revision,set] = useState(0);
  useEffect(() => {
    const change = () => set(value => value + 1);
    events.addEventListener(event, change);
    return () => events.removeEventListener(event, change);
  }, [event]);
  return revision;
}

export function useLoad(load, keys, initial) {
  const [state,set] = useState({ value: initial, loading: true, error: '' });
  useEffect(() => {
    let active = true;
    set(previous => ({ ...previous, loading: previous.value === undefined, error: '' }));
    Promise.resolve().then(load).then(value => {
      if (active) set({ value, loading: false, error: '' });
    }).catch(error => {
      if (active) set(previous => ({ ...previous, loading: false, error: error.message }));
    });
    return () => { active = false; };
  }, keys);
  return state;
}

export function useRemote(url) {
  const revision = useRevision('settled');
  const state = useLoad(async () => ({ ...await cached(url), url }), [url, revision]);
  if (state.value && state.value.url !== url) return { ...state, value:undefined, loading: !state.error };
  return state;
}
export function useRows(entity, options, keys = []) {
  const revision = useRevision();
  return useLoad(() => localList(entity, options), [entity, revision, ...keys], { rows: [], more: false });
}
export function useRecord(entity,id) {
  const revision = useRevision();
  return useLoad(() => localRow(entity,id), [entity,id,revision]);
}
export function useQueue() {
  const revision = useRevision();
  return { ...useLoad(queued,[revision],[]), ...syncState() };
}
