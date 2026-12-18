export function tasks(project, feature, role, revision) {
  const spec = project.specs.get(feature);
  if (!spec) throw new Error('Choose a feature with --feature');
  const { owners, contract, integration } = project.config;
  const document = 'parity/features/' + feature + '.json';
  const names = Object.keys(owners);
  const roles = [
    ['contract', [], ['parity.json', document, ...(contract ?? [])],
      'Define shared expectations and fixtures. Show a failing or missing case before handing off.'],
    ...names.map(name => [name, ['contract'], owners[name].paths,
      'Implement and test your clients. Coordinate shared expectations with the contract owner.']),
    ['integration', names, integration, 'Combine changes and verify all clients and cross-client behavior.'],
  ];
  const jobs = roles.map(([name, deps, paths, instruction]) => {
    const clients = owners[name]?.targets;
    const local = spec.criteria.filter(c => c.level !== 'pair');
    const scoped = clients && local.length;
    const command = ['parity', 'check', '--feature', feature];
    if (scoped) for (const target of clients) command.push('--target', target);
    return {
      id: feature + '-' + name, role: name, ...revision, dependsOn: deps.map(d => feature + '-' + d),
      goal: spec.goal, spec: document, instruction, writeOnly: paths, targets: clients ?? project.targets,
      criteria: scoped ? local : spec.criteria, verify: [...command, '--strict'],
      handoff: 'Report revision, changed paths, results by criterion and blockers. Preserve requirements and stay within scope.',
    };
  }).filter(job => role === undefined || job.role === role);
  if (!jobs.length) throw new Error('Unknown role ' + role);
  return jobs;
}

export function printTasks(jobs, feature) {
  const [job] = jobs;
  if (jobs.length > 1) {
    console.log(job.goal);
    for (const j of jobs) console.log(' ', j.id.padEnd(25), j.dependsOn.length ? 'after ' + j.dependsOn.join(', ') : 'start here');
    console.log('\nOpen a task with parity tasks --feature ' + feature + ' --role contract');
    return;
  }
  console.log(job.id, '·', job.targets.join(', '));
  console.log(job.goal);
  if (job.dependsOn.length) console.log('After', job.dependsOn.join(', '));
  console.log(job.instruction);
  console.log('\nFeature file', job.spec, '\nEdit scope\n  ' + job.writeOnly.join('\n  '));
  console.log('\nAcceptance criteria');
  for (const c of job.criteria) console.log(' ', c.id, '(' + c.level + ')', c.expect);
  console.log('\nRun locally\n  ' + job.verify.join(' ') + '\n\n' + job.handoff);
}
