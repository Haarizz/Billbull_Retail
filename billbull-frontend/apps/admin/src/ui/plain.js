// Plain-language wording for what the platform reports (unit-tested in __tests__/plain.test.js).

const words = (code) => String(code || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/** Audit action codes as a sentence: TENANT_STATUS_CHANGED → "Client status changed". */
export const humanAction = (code) => words(String(code || '').replace(/TENANT/g, 'CLIENT').replace(/MFA/g, 'TWO-STEP'));

const ADVICE = {
  HEALTH: { title: 'Server problem', next: 'Open the health page and press “Check health”.', tab: 'health' },
  SYNC: { title: 'Settings not delivered', next: 'Open the client and press “Send settings now”.', tab: 'overview' },
  MIGRATION: { title: 'Database update incomplete', next: 'Check the server log for the failed update.', tab: 'health' },
  MEMORY: { title: 'Server memory almost full', next: 'Restart the backend in a quiet hour, or give it more memory.', tab: 'health' },
  DISK: { title: 'Server disk almost full', next: 'Free up space on the server.', tab: 'health' },
  BACKUP: { title: 'Backup problem', next: 'Check the backup script on this client’s server.', tab: 'backups' },
  ERRORS: { title: 'Serious errors', next: 'Read what happened and what to do.', tab: 'errors' },
};

/** What a "needs attention" item means and where to go for it. */
export function adviceFor({ kind, message, tenantId }) {
  const a = ADVICE[kind] || { title: words(kind), next: 'Open the client.', tab: 'overview' };
  let { next, tab } = a;
  if (kind === 'BACKUP' && /ever/i.test(message || '')) next = 'Install the backup script on this client’s server.';
  let detail = String(message || '').replace(/^Health is ([A-Z_]+)/, (m, s) => `Health is “${words(s).toLowerCase()}”`);
  if (kind === 'HEALTH' && /never checked|NOT_CONFIGURED/i.test(message || '')) {
    detail = 'This client is not connected to the platform yet.';
    next = 'Follow the server setup steps.';
    tab = 'provisioning';
  }
  return { title: a.title, detail, next, to: `/tenants/${tenantId}/${tab}` };
}

const connected = (t) => ['UP', 'DEGRADED'].includes(t.healthStatus)
  || (t.status !== 'ONBOARDING' && Boolean(t.healthStatus) && !['NOT_CONFIGURED', 'AGENT_OFF', 'UNKNOWN'].includes(t.healthStatus));

/**
 * What is still missing before a client is fully set up. `backup` is the client's row from the
 * backup report (null when it has none). Returns [] once every required step is done.
 */
export function setupSteps(tenant, backup) {
  if (!tenant || tenant.status === 'ARCHIVED') return [];
  const steps = [
    { key: 'server', label: 'Connect the server', help: 'Install the setup files on the client’s server.', done: connected(tenant), to: 'provisioning' },
    { key: 'plan', label: 'Choose a plan', help: 'Without a plan everything is on and unlimited.', done: Boolean(tenant.planCode), optional: true, to: 'plan' },
    { key: 'backup', label: 'Receive the first backup', help: 'Install the backup script on the server.', done: Boolean(backup?.lastSuccessAt), to: 'backups' },
    { key: 'live', label: 'Mark the client as live', help: 'Change the status from Onboarding to Active.', done: tenant.status !== 'ONBOARDING', to: 'status' },
  ];
  return steps.some((s) => !s.done && !s.optional) ? steps : [];
}
