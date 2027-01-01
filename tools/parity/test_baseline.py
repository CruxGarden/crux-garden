from copy import deepcopy
import unittest

from baseline import assignments, audit, check_runners


class ParityBaseline(unittest.TestCase):
    def setUp(self):
        self.plan = dict(action='plan', base='head', dirty=False, filtered=False, rows=[
            dict(feature='files', criterion='AC-files-1', test='open', required=True,
                 target=target, level='pair' if '->' in target else 'ui', status='required')
            for target in ('ios', 'android', 'web', 'ios->desktop', 'android->desktop')
        ])
        self.report = dict(action='check', base='head', dirty=False, gate=True,
                           rows=[dict(r, status='pass') for r in self.plan['rows'][:3]])

    def test_scope_changes_require_review(self):
        before = assignments(self.plan)
        self.plan['rows'][2]['required'] = False
        self.assertNotEqual(before, assignments(self.plan))
        for i in (0, 3):
            one_phone = deepcopy(self.plan)
            one_phone['rows'][i]['required'] = False
            with self.assertRaises(ValueError):
                assignments(one_phone)

    def test_client_and_paired_evidence_are_distinct(self):
        audit(self.plan, self.report, False)
        with self.assertRaises(ValueError):
            audit(self.plan, self.report, True)
        self.report['rows'] = [dict(r, status='pass') for r in self.plan['rows'][3:]]
        audit(self.plan, self.report, True)

    def test_disjoint_paired_reports_need_the_same_clean_revision_and_all_passes(self):
        left, right = [dict(self.report, filtered=True, rows=[dict(row, status='pass')])
                       for row in self.plan['rows'][3:]]
        audit(self.plan, left, True, additional=[right])
        for change in (dict(dirty=True), dict(base='stale'), dict(action='plan'),
                       dict(gate=False), dict(rows=[]), dict(rows=left['rows']),
                       dict(rows=self.report['rows']),
                       dict(rows=[dict(right['rows'][0], status='fail')])):
            with self.subTest(change=change), self.assertRaises(ValueError):
                audit(self.plan, left, True, additional=[dict(right, **change)])
        with self.assertRaises(ValueError):
            audit(self.plan, left, True, additional=[right, left])
        with self.assertRaises(ValueError):
            audit(self.plan, left, True)
        with self.assertRaises(ValueError):
            audit(self.plan, self.report, False, additional=[right])

    def test_split_pairs_may_omit_only_unassigned_proposals(self):
        left, right = [dict(self.report, filtered=True, rows=[dict(row, status='pass')])
                       for row in self.plan['rows'][3:]]
        proposal = dict(left['rows'][0], target='web->ios', required=False, status='planned')
        self.plan['rows'].append(proposal)
        audit(self.plan, left, True, additional=[right])
        with self.assertRaises(ValueError):
            audit(self.plan, dict(left, rows=left['rows'] + right['rows']), True)
        for patch in (dict(status='fail'), dict(required=True, status='pass')):
            extra = dict(left, rows=[dict(proposal, **patch)])
            with self.assertRaises(ValueError):
                audit(self.plan, left, True, additional=[right, extra])

    def test_dropping_a_paired_runner_or_adding_an_unverified_device_fails(self):
        runners = self.plan['rows'][:]
        check_runners(self.plan, runners)
        with self.assertRaisesRegex(ValueError, 'android->desktop'):
            check_runners(self.plan, runners[:-1])
        television = dict(feature='garden-visits', criterion='AC-garden-visits-2',
                          level='device', test='living-room', target='desktop', required=True)
        self.plan['rows'].append(television)
        check_runners(self.plan, runners)
        television['criterion'] = 'AC-garden-visits-999'
        with self.assertRaisesRegex(ValueError, '999'):
            check_runners(self.plan, runners)

    def test_ci_keeps_physical_check_missing_and_rejects_other_failures(self):
        tv = dict(feature='garden-visits', criterion='AC-garden-visits-2',
                  level='device', test='living-room', target='desktop', required=True)
        self.plan['rows'].append(tv)
        report = dict(self.report, gate=False, rows=self.report['rows'] + [dict(tv, status='missing')])
        audit(self.plan, report, False, automated=True)
        with self.assertRaises(ValueError):
            audit(self.plan, report, False)
        for idx, status in [(0, 'missing'), (2, 'error'), (-1, 'fail')]:
            changed = deepcopy(report)
            changed['rows'][idx]['status'] = status
            with self.assertRaises(ValueError):
                audit(self.plan, changed, False, automated=True)
        with self.assertRaises(ValueError):
            audit(self.plan, dict(report, gate=True), False, automated=True)

    def test_fail_closed(self):
        rows = self.report['rows']
        for patch in (dict(base='old'), dict(dirty=True), dict(gate=False),
                      dict(action='plan'), dict(rows=rows[:-1]), dict(rows=rows + rows)):
            with self.assertRaises(ValueError):
                audit(self.plan, {**self.report, **patch}, False)
        for patch in (dict(required=False), dict(status='missing'), dict(status='planned'),
                      dict(status='fail'), dict(criterion='substitute')):
            report = deepcopy(self.report)
            report['rows'][0].update(patch)
            with self.assertRaises(ValueError):
                audit(self.plan, report, False)

    def test_summary_does_not_count_optional_work_as_failures(self):
        from contextlib import redirect_stdout
        from io import StringIO
        from summary import summary
        report = deepcopy(self.report)
        report.update(filtered=True, gate=False)
        report['rows'][0]['status'] = 'missing'
        report['rows'].append(dict(report['rows'][2], criterion='proposal', required=False, status='planned'))
        output = StringIO()
        with redirect_stdout(output):
            summary(report)
        self.assertIn('2 of 3 required checks passed. 1 optional', output.getvalue())
        self.assertIn('ios · AC-files-1 (ui) · missing', output.getvalue())
        self.assertIn('| web | 1 | 1 | 0 | 1 |', output.getvalue())
