import { contextBridge, ipcRenderer } from 'electron';
import type { JibamApi } from '../shared/ipc';

const api: JibamApi = {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    resetLedger: () => ipcRenderer.invoke('settings:resetLedger'),
  },
  wallets: {
    list: (includeArchived) => ipcRenderer.invoke('wallets:list', includeArchived),
    create: (input) => ipcRenderer.invoke('wallets:create', input),
    update: (id, patch) => ipcRenderer.invoke('wallets:update', id, patch),
    delete: (id) => ipcRenderer.invoke('wallets:delete', id),
    reconcile: (walletId, actualBalance, notes) =>
      ipcRenderer.invoke('wallets:reconcile', walletId, actualBalance, notes),
  },
  categories: {
    list: () => ipcRenderer.invoke('categories:list'),
    listWithStats: () => ipcRenderer.invoke('categories:listWithStats'),
    create: (input) => ipcRenderer.invoke('categories:create', input),
    update: (id, patch) => ipcRenderer.invoke('categories:update', id, patch),
    delete: (id, reassignToCategoryId) =>
      ipcRenderer.invoke('categories:delete', id, reassignToCategoryId),
    merge: (sourceIds, targetId, options) =>
      ipcRenderer.invoke('categories:merge', sourceIds, targetId, options),
    detectDuplicates: () => ipcRenderer.invoke('categories:detectDuplicates'),
    updateBudget: (id, monthlyBudget) =>
      ipcRenderer.invoke('categories:updateBudget', id, monthlyBudget),
  },
  entities: {
    list: () => ipcRenderer.invoke('entities:list'),
    create: (input) => ipcRenderer.invoke('entities:create', input),
    update: (id, patch) => ipcRenderer.invoke('entities:update', id, patch),
    merge: (sourceId, targetId) => ipcRenderer.invoke('entities:merge', sourceId, targetId),
    personBalances: () => ipcRenderer.invoke('entities:personBalances'),
    statement: (entityId) => ipcRenderer.invoke('entities:statement', entityId),
    waiveDebt: (personId, amount, notes) =>
      ipcRenderer.invoke('entities:waiveDebt', personId, amount, notes),
    reconcileBalance: (personId, actualBalance, notes) =>
      ipcRenderer.invoke('entities:reconcileBalance', personId, actualBalance, notes),
  },
  transactions: {
    list: (filter) => ipcRenderer.invoke('transactions:list', filter),
    create: (input) => ipcRenderer.invoke('transactions:create', input),
    update: (id, input) => ipcRenderer.invoke('transactions:update', id, input),
    delete: (id) => ipcRenderer.invoke('transactions:delete', id),
  },
  dashboard: {
    summary: (filter) => ipcRenderer.invoke('dashboard:summary', filter),
  },
  reports: {
    query: (filter) => ipcRenderer.invoke('reports:query', filter),
    export: (options) => ipcRenderer.invoke('reports:export', options),
  },
  security: {
    getStatus: () => ipcRenderer.invoke('security:getStatus'),
    setPin: (pin, currentSecret) => ipcRenderer.invoke('security:setPin', pin, currentSecret),
    removePin: () => ipcRenderer.invoke('security:removePin'),
    setPattern: (pattern, currentSecret) =>
      ipcRenderer.invoke('security:setPattern', pattern, currentSecret),
    removePattern: () => ipcRenderer.invoke('security:removePattern'),
    setPassword: (password, currentSecret) =>
      ipcRenderer.invoke('security:setPassword', password, currentSecret),
    removePassword: () => ipcRenderer.invoke('security:removePassword'),
    updatePolicy: (patch) => ipcRenderer.invoke('security:updatePolicy', patch),
    setVaultEncrypted: (enabled, verify) =>
      ipcRenderer.invoke('security:setVaultEncrypted', enabled, verify),
    disableLock: () => ipcRenderer.invoke('security:disableLock'),
    lockNow: () => ipcRenderer.invoke('security:lockNow'),
    unlock: (method, value) => ipcRenderer.invoke('security:unlock', method, value),
    unlockBiometric: () => ipcRenderer.invoke('security:unlockBiometric'),
    testBiometric: () => ipcRenderer.invoke('security:testBiometric'),
    notifyActivity: () => ipcRenderer.invoke('security:notifyActivity'),
  },
  onLockStateChanged: (callback) => {
    const listener = (_event: unknown, locked: boolean) => {
      callback(locked);
    };
    ipcRenderer.on('security:lockChanged', listener);
    return () => {
      ipcRenderer.removeListener('security:lockChanged', listener);
    };
  },
  fx: {
    getRate: (from, to) => ipcRenderer.invoke('fx:getRate', from, to),
    setManualRate: (from, to, rate) => ipcRenderer.invoke('fx:setManualRate', from, to, rate),
    listCached: () => ipcRenderer.invoke('fx:listCached'),
  },
  recurring: {
    list: () => ipcRenderer.invoke('recurring:list'),
    create: (input) => ipcRenderer.invoke('recurring:create', input),
    delete: (id) => ipcRenderer.invoke('recurring:delete', id),
    processDue: () => ipcRenderer.invoke('recurring:processDue'),
  },
  importer: {
    commit: (payload) => ipcRenderer.invoke('importer:commit', payload),
    restoreSnapshot: (snapshot) => ipcRenderer.invoke('importer:restoreSnapshot', snapshot),
  },
  backup: {
    exportSqlite: () => ipcRenderer.invoke('backup:exportSqlite'),
    exportJsonGz: () => ipcRenderer.invoke('backup:exportJsonGz'),
    exportXlsx: () => ipcRenderer.invoke('backup:exportXlsx'),
    restoreSqlite: () => ipcRenderer.invoke('backup:restoreSqlite'),
    restoreJson: () => ipcRenderer.invoke('backup:restoreJson'),
    sendEmailNow: () => ipcRenderer.invoke('backup:sendEmailNow'),
  },
  googleDrive: {
    getStatus: () => ipcRenderer.invoke('googleDrive:getStatus'),
    updateConfig: (patch) => ipcRenderer.invoke('googleDrive:updateConfig', patch),
    connect: () => ipcRenderer.invoke('googleDrive:connect'),
    disconnect: () => ipcRenderer.invoke('googleDrive:disconnect'),
    backupNow: () => ipcRenderer.invoke('googleDrive:backupNow'),
    listBackups: () => ipcRenderer.invoke('googleDrive:listBackups'),
    restoreBackup: (fileId, passphrase) =>
      ipcRenderer.invoke('googleDrive:restoreBackup', fileId, passphrase),
    deleteBackup: (fileId) => ipcRenderer.invoke('googleDrive:deleteBackup', fileId),
  },
  onProgress: (callback) => {
    const listener = (_event: unknown, progress: Parameters<typeof callback>[0]) => {
      callback(progress);
    };
    ipcRenderer.on('task:progress', listener);
    return () => {
      ipcRenderer.removeListener('task:progress', listener);
    };
  },
};

contextBridge.exposeInMainWorld('jibamApi', api);
