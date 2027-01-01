# 0119 · Profile roles, connections and one Home plan

Accepted for the feature branch. This updates [Profiles](0118-home-profiles.md), [Account](0113-home-backups.md) and [Visits](0114-garden-visits.md). The original visit and file review rules still apply.

## Who controls this installation

The first profile is Admin. On an existing Home, transactionally upgrade the profile index to version 2. The person who claimed the original Library is the first Admin. Existing additional people become Members and keep their previous access to Shared and Home conversations. A missing role or missing admin on a populated index is a recovery error. Keep the profile index, owner marker and all Library folders together. An older owner cannot open the upgraded index.

An Admin can add local profiles or change another person's permissions after confirming their PIN again. An Admin cannot change their own role, unlock another Library or read other people's private conversations through these controls. The signed-in profile determines the service session. Choosing another invalidates the previous session. The PIN protects app access within a trusted operating system account.

Members and Admins can use Shared, talk to everyone at Home and connect independently. A Child begins with Shared, Home conversations and AI disabled. Each is a separate choice. Enabling Shared or Home conversations includes existing material. Check permission for lists, reads, sends and attachment retrieval. Local direct and selected group conversations still require membership. AI Off takes precedence.

The display name for Home and Mood settings belong to the current profile. Save just the changes to lighting, weather or theme. Unsupported options stay intact for other clients. These preferences leave the owner only for its own clients. Paired phones can read their profile settings. Changing them requires both Conversations and Edit. Phones cannot add people, manage roles, approve connections or manage billing.

## Connect a person

On desktop and its local web app, each person chooses a local label and exchanges a one-use public card with the other person through a channel they trust. Each side must save within five minutes. This reuses the per-relationship Visit protocol. A person can keep multiple contacts with different users on one or more other Homes. Names do not authenticate a remote person. Neither side needs or receives a household roster, private Library address or global profile identifier.

Before connecting as a Child, an Admin compares the other person's public card, then grants access for that exact contact with their PIN. A newly saved card with the same name needs its own approval. Revoking the approval blocks subsequent authentication. End an active call to close its existing peer channel. Unrestricted guests, group visits, Builder invitations and shared displays stay unavailable on the supervised route. The native mobile clients keep their independent peer keys and visit history scoped to the pairing. They do not copy private contact keys from an owner. Supervised connections use the Home owner interface.

## One subscription

The first successful Admin sign-in binds the installation to one verified account ID. Every later sign-in must match it, including after switching admins or changing the email for that account. Signing out clears the session, keeps the binding and leaves billing unchanged. The owner never writes billing tokens or payment credentials into the profile index. Each private Library has independent backup settings.

An Admin uses the owner Account panel for prices, checkout, usage, invoices and changes. The hosted API resolves the customer and subscription from the authenticated account. Home opens the provider's [targeted review](https://docs.stripe.com/customer-management/portal-deep-links) for plan, payment and cancellation changes. Home reads the current plan again after return. The provider confirms any change. Canceling a pending checkout is separate from ending a subscription.

With online AI enabled, the linked account holder can authorize Included AI for a Member or AI-enabled Child via an email code for that session. This uses the same allowance. It gives that person no billing controls, invoice list, cloud backup access or persistent account credentials. Gyro still requires a deliberate connection and only receives selected messages. A profile switch ends authorization.

## Trade-offs

A directory shared across connected Homes would expose unrelated people. A single household contact key would make it difficult to remove just one relationship. Persisting the administrator's tokens for every profile would undermine private sessions. This design requires a new sign-in after switching if the next person needs Included AI. Changing the account bound to a Home and lost-PIN recovery remain separate work.
