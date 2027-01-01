# Home parity baseline

This table records **required checks**. See the [run guide](README.md) for evidence.
A dash means there is no assignment here. A phone-to-Home test runs separately from a phone-only check.
Unassigned proposals are listed for review. They contribute no passes.

## 270 required checks

| Client or connection | Required |
| --- | ---: |
| Android | 24 |
| Android → Desktop | 29 |
| Desktop | 76 |
| iOS | 24 |
| iOS → Android | 1 |
| iOS → Desktop | 29 |
| Web | 87 |

## [Join a TV visit from a phone](../../parity/features/assisted-visits.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-assisted-visits-1 · phone-tv-media | pair | – | – | – | – | android->desktop, ios->desktop |

## [Use Atlas apps and linked notes across clients](../../parity/features/atlas-apps.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-atlas-apps-1 · app-graft | ui | – | yes | – | – | – |
| AC-atlas-apps-10 · linked-gyro-review | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-atlas-apps-11 · linked-app-author | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-atlas-apps-12 · gyro-chat | ui | – | yes | – | – | – |
| AC-atlas-apps-13 · library-access | ui | – | yes | – | – | – |
| AC-atlas-apps-14 · linked-gyro-chat | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-atlas-apps-15 · offline-reading | ui | – | yes | – | – | – |
| AC-atlas-apps-16 · linked-offline-reading | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-atlas-apps-17 · atlas-collaboration | ui | – | yes | – | – | – |
| AC-atlas-apps-18 · visit-continuity | ui | – | yes | – | – | – |
| AC-atlas-apps-2 · app-player | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-atlas-apps-3 · atlas-views | ui | – | yes | – | – | – |
| AC-atlas-apps-4 · saved-versions | ui | – | yes | – | – | – |
| AC-atlas-apps-5 · app-author | ui | – | yes | – | – | – |
| AC-atlas-apps-6 · note-links | ui | – | yes | – | – | – |
| AC-atlas-apps-7 · note-history | ui | – | yes | – | – | – |
| AC-atlas-apps-8 · linked-note-history | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-atlas-apps-9 · atlas-tools | ui | – | yes | – | – | – |

## [Browse the Calendar and find due items](../../parity/features/calendar.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-calendar-1 · calendar-month | ui | yes | yes | – | – | – |
| AC-calendar-10 · agenda-colors | ui | yes | yes | – | – | – |
| AC-calendar-11 · paired-count | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-calendar-12 · repeated-hour | ui | yes | yes | – | – | – |
| AC-calendar-13 · paired-repeated-hour | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-calendar-2 · local-days | logic | yes | yes | yes | yes | – |
| AC-calendar-3 · paired-month | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-calendar-4 · paired-retry | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-calendar-5 · paired-snooze | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-calendar-6 · paired-skipped | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-calendar-7 · skipped-month | ui | yes | yes | – | – | – |
| AC-calendar-8 · paired-due | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-calendar-9 · due-filter | ui | yes | yes | – | – | – |

## [Deliver Calendar alerts while Home is out of focus](../../parity/features/calendar-alerts.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-calendar-alerts-1 · external-save | ui | yes | yes | – | – | – |
| AC-calendar-alerts-2 · deadline-retry | ui | yes | yes | – | – | – |
| AC-calendar-alerts-3 · claimed-elsewhere | ui | yes | yes | – | – | – |
| AC-calendar-alerts-4 · minimize-read | ui | yes | yes | – | – | – |
| AC-calendar-alerts-5 · pending-save | ui | yes | yes | – | – | – |
| AC-calendar-alerts-6 · remote-timer-during-cancel | ui | yes | yes | – | – | – |
| AC-calendar-alerts-7 · late-pending-timer | ui | yes | yes | – | – | – |

## [Save schedules and hear alerts on Home](../../parity/features/calendar-owner.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-calendar-owner-10 · calendar-edit | ui | yes | yes | – | – | – |
| AC-calendar-owner-13 · timer-sound | ui | yes | yes | – | – | – |
| AC-calendar-owner-20 · retry-save | ui | yes | yes | – | – | – |
| AC-calendar-owner-4 · schedule | ui | yes | yes | – | – | – |

## [Keep conversations at the current location](../../parity/features/conversation-locations.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-conversation-locations-1 · panel-addresses | logic | yes | – | yes | yes | – |
| AC-conversation-locations-2 · panel-sends | ui | – | yes | – | – | – |

## [Withdraw a paired phone’s Files access](../../parity/features/files-access.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-files-access-1 · withdrawal | pair | – | – | – | – | android->desktop, ios->desktop |

## [Read previews and play originals with permission from Home](../../parity/features/files-preview.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-files-preview-1 · preview-grant | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-files-preview-2 · meta-preview | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-files-preview-3 · playback-grant | pair | – | – | – | – | android->desktop, ios->desktop |

## [Find a Crux through the tree or its connections](../../parity/features/garden-view.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-garden-view-1 · links | logic | yes | – | yes | yes | – |
| AC-garden-view-2 · path | logic | yes | – | yes | yes | – |
| AC-garden-view-3 · back | logic | yes | – | yes | yes | – |
| AC-garden-view-4 · move | logic | yes | – | yes | yes | – |
| AC-garden-view-5 · search | logic | yes | – | yes | yes | – |
| AC-garden-view-6 · preview | logic | yes | – | yes | yes | – |
| AC-garden-view-7 · clicks | ui | yes | – | – | – | – |
| AC-garden-view-8 · files | ui | yes | – | – | – | – |

## [Visit another family's Garden](../../parity/features/garden-visits.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-garden-visits-1 · direct | ui | – | yes | – | – | – |
| AC-garden-visits-10 · group-tv | ui | – | yes | – | – | – |
| AC-garden-visits-11 · group-meeting | ui | – | yes | – | – | – |
| AC-garden-visits-12 · group-files | ui | – | yes | – | – | – |
| AC-garden-visits-13 · private-review | ui | – | yes | – | – | – |
| AC-garden-visits-14 · review-route | ui | – | yes | – | – | – |
| AC-garden-visits-15 · early-packets | ui | – | yes | – | – | – |
| AC-garden-visits-16 · host-review | ui | – | yes | – | – | – |
| AC-garden-visits-17 · host-probe | ui | – | yes | – | – | – |
| AC-garden-visits-18 · host-upload | ui | – | yes | – | – | – |
| AC-garden-visits-19 · host-local | ui | – | yes | – | – | – |
| AC-garden-visits-2 · living-room | device | yes | – | – | – | – |
| AC-garden-visits-20 · room-consent | ui | – | yes | – | – | – |
| AC-garden-visits-21 · regroup | ui | – | yes | – | – | – |
| AC-garden-visits-22 · direct-contacts | logic | yes | – | yes | yes | – |
| AC-garden-visits-23 · mobile-transport | pair | – | – | – | – | ios->android |
| AC-garden-visits-24 · inbox | ui | – | yes | – | – | – |
| AC-garden-visits-25 · assisted-signaling | logic | yes | – | yes | yes | – |
| AC-garden-visits-3 · different-networks (proposed) | pair | – | – | – | – | – |
| AC-garden-visits-4 · saved-display | ui | – | yes | – | – | – |
| AC-garden-visits-5 · tv-link | ui | – | yes | – | – | – |
| AC-garden-visits-6 · groups | ui | – | yes | – | – | – |
| AC-garden-visits-7 · review | ui | – | yes | – | – | – |
| AC-garden-visits-8 · chat | ui | – | yes | – | – | – |
| AC-garden-visits-9 · calls | ui | – | yes | – | – | – |

## [Guide first use on web and paired phones](../../parity/features/guided-setup.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-guided-setup-1 · guided-first-use | ui | – | yes | – | – | – |
| AC-guided-setup-2 · paired-guide | logic | – | – | yes | yes | – |

## [Check the subscription on a personal Home](../../parity/features/home-account.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-home-account-1 · allowances | ui | – | yes | – | – | – |
| AC-home-account-2 · plan-actions | ui | – | yes | – | – | – |
| AC-home-account-3 · subscription | ui | – | yes | – | – | – |
| AC-home-account-4 · linked-plan | ui | – | yes | – | – | – |

## [Navigate Home as a Garden](../../parity/features/home-navigation.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-home-navigation-1 · map | ui | yes | – | – | – | – |
| AC-home-navigation-10 · export-parts | ui | yes | – | – | – | – |
| AC-home-navigation-11 · check-folder | ui | yes | – | – | – | – |
| AC-home-navigation-12 · watch-folder | ui | yes | – | – | – | – |
| AC-home-navigation-13 · transfer-history | ui | yes | – | – | – | – |
| AC-home-navigation-14 · change-review | ui | yes | – | – | – | – |
| AC-home-navigation-15 · source-check | ui | yes | – | – | – | – |
| AC-home-navigation-16 · checked-copy | ui | yes | – | – | – | – |
| AC-home-navigation-17 · source-review | ui | yes | – | – | – | – |
| AC-home-navigation-18 · home-actions | ui | yes | – | – | – | – |
| AC-home-navigation-19 · builder | ui | yes | – | – | – | – |
| AC-home-navigation-2 · return | ui | yes | – | – | – | – |
| AC-home-navigation-20 · app-graft | ui | yes | – | – | – | – |
| AC-home-navigation-21 · profile-conversations | ui | yes | – | – | – | – |
| AC-home-navigation-22 · profile-media | ui | yes | – | – | – | – |
| AC-home-navigation-23 · guided-first-use | ui | yes | – | – | – | – |
| AC-home-navigation-3 · collection | ui | yes | – | – | – | – |
| AC-home-navigation-4 · growth | ui | yes | – | – | – | – |
| AC-home-navigation-5 · map-controls | ui | yes | – | – | – | – |
| AC-home-navigation-6 · map-pan | ui | yes | – | – | – | – |
| AC-home-navigation-7 · route-motion | ui | yes | – | – | – | – |
| AC-home-navigation-8 · map-focus | ui | yes | – | – | – | – |
| AC-home-navigation-9 · migrate | ui | yes | – | – | – | – |

## [Control family visits in the personal Home app](../../parity/features/home-visits.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-home-visits-1 · personal-call | ui | yes | – | – | – | – |

## [Manage the household calendar, lights and thermostats](../../parity/features/household.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-household-1 · due | logic | yes | – | – | – | – |
| AC-household-11 · timer | logic | yes | – | – | – | – |
| AC-household-12 · scene-retry | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-household-14 · gyro-review | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-household-15 · timer-review | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-household-16 · light-review | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-household-19 · calendar-month | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-household-2 · thermostat | logic | yes | – | – | – | – |
| AC-household-21 · background-reminder | ui | yes | yes | – | – | – |
| AC-household-22 · shared-chime | logic | yes | – | – | – | – |
| AC-household-3 · lights | logic | yes | – | – | – | – |
| AC-household-7 · grant | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-household-8 · calendar-access | ui | yes | yes | – | – | – |
| AC-household-9 · appliance-access | ui | yes | yes | – | – | – |

## [Review and confirm Smart Home actions](../../parity/features/household-controls.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-household-controls-1 · light-request | ui | yes | yes | – | – | – |
| AC-household-controls-2 · dictation | ui | yes | yes | – | – | – |
| AC-household-controls-3 · controls | ui | yes | yes | – | – | – |
| AC-household-controls-4 · review-revocation | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-household-controls-5 · smart-home-colors | ui | yes | yes | – | – | – |
| AC-household-controls-6 · room-review | logic | – | – | yes | yes | – |

## [Choose the Garden lighting](../../parity/features/lighting.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-lighting-1 · choices | logic | yes | yes | yes | yes | – |
| AC-lighting-2 · local | logic | yes | yes | yes | yes | – |
| AC-lighting-3 · presets | logic | yes | yes | yes | yes | – |
| AC-lighting-4 · picker | ui | yes | – | – | – | – |
| AC-lighting-5 · motion (proposed) | device | – | – | – | – | – |
| AC-lighting-6 · solar | logic | yes | yes | yes | yes | – |
| AC-lighting-7 · paired-surfaces | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-lighting-8 · paired-calendar-colors | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-lighting-9 · paired-smart-colors | pair | – | – | – | – | android->desktop, ios->desktop |

## [Message another person in Crux Garden](../../parity/features/messages.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-messages-1 · compose | ui | – | yes | – | – | – |
| AC-messages-10 · addressed | ui | – | yes | – | – | – |
| AC-messages-11 · profiles | ui | – | yes | – | – | – |
| AC-messages-12 · people | ui | – | yes | – | – | – |
| AC-messages-2 · rejection | ui | – | yes | – | – | – |
| AC-messages-3 · delivery (proposed) | pair | – | – | – | – | – |
| AC-messages-4 · privacy (proposed) | pair | – | – | – | – | – |
| AC-messages-5 · group | ui | – | yes | – | – | – |
| AC-messages-6 · shared | ui | – | yes | – | – | – |
| AC-messages-7 · scope | ui | – | yes | – | – | – |
| AC-messages-8 · independent | ui | – | yes | – | – | – |
| AC-messages-9 · media | ui | – | yes | – | – | – |

## [Find, move and recover personal work](../../parity/features/personal-files.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-personal-files-1 · find | logic | yes | yes | yes | yes | – |
| AC-personal-files-10 · local-copy | ui | – | yes | – | – | – |
| AC-personal-files-11 · local-trail | ui | – | yes | – | – | – |
| AC-personal-files-2 · placement | logic | yes | yes | yes | yes | – |
| AC-personal-files-3 · recovery | logic | yes | yes | yes | yes | – |
| AC-personal-files-4 · atlas | logic | yes | yes | yes | yes | – |
| AC-personal-files-5 · tags | logic | yes | yes | yes | yes | – |
| AC-personal-files-6 · local-preview | ui | – | yes | – | – | – |
| AC-personal-files-7 · local-history | ui | – | yes | – | – | – |
| AC-personal-files-8 · paired-history | pair | – | – | – | – | android->desktop, ios->desktop |
| AC-personal-files-9 · local-playback | ui | – | yes | – | – | – |

## [Resume playback and prepare imports on paired phones](../../parity/features/phone-files.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-phone-files-1 · playback-positions | logic | – | – | yes | yes | – |
| AC-phone-files-2 · import-batch | logic | – | – | yes | yes | – |

## [Change the weather after starting in Clear](../../parity/features/weather.json)

| Check | Level | Desktop | Web | iOS | Android | Paired checks |
| --- | --- | --- | --- | --- | --- | --- |
| AC-weather-1 · manual | ui | yes | yes | – | – | – |
| AC-weather-2 · manual | logic | – | – | yes | yes | – |
