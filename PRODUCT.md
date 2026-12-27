# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The owner, who runs Firefly and deploys personal projects to it. Invited users come after the v1.5 hardening gate.

## Product Purpose

Phoenix Firefly is a self-hosted platform for running Dockerfile projects on Raspberry Pis at home. The landing page (`frontend/`) explains the project. The dashboard (`dashboard/`) shows what each app and pod is using and what is going wrong.

## Operating Context

The dashboard is opened from the owner's own devices over Tailscale. It is developed on a Mac and runs on `firefly-pi`.

## Capabilities and Constraints

- The dashboard is one page and only reads. It cannot change the cluster.
- It is tailnet only and has no login. Logs may contain secrets.
- Missing data is shown as unavailable, never as zero.
- `firefly-pi` has 8GB of memory and runs every app, so everything added to it stays small.

## Brand Commitments

The name is Firefly. The dashboard shares the landing page's identity: charcoal surfaces, Geist, square controls and one chartreuse accent. Authored copy has no em or en dashes.

## Evidence on Hand

Live figures come from the cluster. Sample figures are made up and labelled as sample data on screen.

## Product Principles

- Put problems before statistics.
- Say how old the data is.
- Use the cluster's own names for things, with a plain explanation beside them.

## Accessibility & Inclusion

No formal standard is set. State is never shown by color alone, and every control works from the keyboard.
