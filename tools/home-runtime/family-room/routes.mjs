// Names refer to the two trusted loopback forwarding servers in the trial.
// Selecting a control gateway grants no permission to forward media there.
export function mediaRoutes(policy, hosts) {
  if (policy === 'Direct') return { allowDirect: true, allowed: [] };
  if (policy !== 'Hosted' && policy !== 'Auto') return null;
  if (!['Both', 'Birch', 'Willow'].includes(hosts)) return null;
  return {
    allowDirect: policy === 'Auto',
    allowed: hosts === 'Both' ? ['Birch', 'Willow'] : [hosts],
  };
}

// The trial's standby gateway has only its own local forwarding server.
// A mix of direct-only and hosted-only preferences cannot be combined.
export function canTransfer(members) {
  return (
    members.length >= 2 &&
    members.every((m) => m.approvedBackup === true) &&
    (members.every((m) => m.allowDirect === true) ||
      members.every((m) => m.allowed?.includes('Willow') === true))
  );
}
