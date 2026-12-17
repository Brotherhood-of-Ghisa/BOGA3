import { SQLiteStorage, Storage as defaultStorage } from 'expo-sqlite/kv-store';

import { backendStorage } from './atlas';

// Some account resets enumerate the entire store, including sync adoption
// markers. Atlas must never read or reset the ordinary client's preferences.
export const resolveDeviceStorage = () => {
  const storage = backendStorage();
  return storage ? new SQLiteStorage(storage.preferences) : defaultStorage;
};

export const Storage = resolveDeviceStorage();
