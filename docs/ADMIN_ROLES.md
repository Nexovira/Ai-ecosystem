# Nexovira administration roles

Nexovira uses server-controlled Supabase roles. A role is never accepted from editable user metadata or a browser-supplied email/header.

| Role | Intended access |
| --- | --- |
| `super_admin` | Full ecosystem control, security and team-role administration, invitations, and emergency access. Reserved for the platform owner. |
| `platform_admin` | Day-to-day platform operations and administration across non-financial modules. Cannot grant roles or manage Super Admins. |
| `content_manager` | Public site content, banners, service listings, expert profiles, digital publication details and publishing workflow. |
| `catalog_manager` | Physical Marketplace products, product categories, descriptions, images, availability and catalogue publishing. No seller dashboard. |
| `academy_manager` | Academy courses, instructors, lessons, enrolments and learning content. |
| `finance_manager` | Orders accounting, payments, refunds, wallet operations, payouts and financial reconciliation. |
| `support_agent` | Customer support and account/order lookup. No payment, wallet or role-management actions. |
| `marketing_manager` | Campaigns, promotions, affiliate offers and marketing content. No finance settlement or role-management actions. |
| `analyst` | Read-only analytics and reporting. |

Only the Super Admin can send invitations through the `nexovira-invite-user` Edge Function. The invited role is stored in a protected pending-invitation table and applied by a database trigger when Supabase Auth creates the invited account. Invitation links expire according to the project's Supabase Auth email configuration; the pending role record expires after seven days.

## Current implementation boundary

The role tables, first-user Super Admin bootstrap, RLS checks and invitation Edge Function are deployed to the new Supabase project. The current web application still has Firebase-based authentication and therefore does not yet have a connected team-invitation screen. Do not treat the invitation screen or full module-by-module role enforcement as complete until the app's authentication migration and UI integration are merged and tested.
