import { Body, Button, Container, Head, Heading, Html, Preview, Section, Text } from '@react-email/components'

export type StaffInviteEmailProps = {
  inviterName: string
  roleLabel: string
  eventNames: string[]
  url: string
  hasAccount: boolean
}

/** Invite for a new staff member. Plain admin style, no attendee branding. */
export function StaffInviteEmail({ inviterName, roleLabel, eventNames, url, hasAccount }: StaffInviteEmailProps) {
  const forEvents = eventNames.length ? ` for ${eventNames.join(', ')}` : ''
  return (
    <Html lang="en">
      <Head />
      <Preview>{`${inviterName} added you to Sedibeng Events as ${roleLabel}`}</Preview>
      <Body style={{ backgroundColor: '#FAFAFA', fontFamily: 'Inter, Arial, sans-serif', color: '#0A0A0A' }}>
        <Container style={{ maxWidth: 480, margin: '24px auto', padding: 24, backgroundColor: '#FFFFFF', border: '1px solid #E5E5E5', borderRadius: 8 }}>
          <Heading as="h1" style={{ fontSize: 20, fontWeight: 600, margin: '0 0 12px' }}>
            You&apos;re invited to Sedibeng Events
          </Heading>
          <Text style={{ fontSize: 14, lineHeight: '22px', margin: '0 0 12px' }}>
            {inviterName} added you as <b>{roleLabel}</b>{forEvents}.
          </Text>
          <Text style={{ fontSize: 14, lineHeight: '22px', margin: '0 0 20px' }}>
            {hasAccount
              ? 'You already have an account with this email. Open the link to set a staff password and add an authenticator app.'
              : 'Open the link to set your password and add an authenticator app.'}
          </Text>
          <Section>
            <Button href={url} style={{ backgroundColor: '#171717', color: '#FFFFFF', borderRadius: 6, padding: '12px 18px', fontSize: 14, fontWeight: 500 }}>
              Set up my account
            </Button>
          </Section>
          <Text style={{ fontSize: 12, color: '#737373', margin: '20px 0 0' }}>
            This invite link works once and expires 7 days after it was sent. If you weren&apos;t expecting it, ignore this email.
          </Text>
        </Container>
      </Body>
    </Html>
  )
}

export function staffInviteText({ inviterName, roleLabel, eventNames, url }: StaffInviteEmailProps) {
  const forEvents = eventNames.length ? ` for ${eventNames.join(', ')}` : ''
  return `${inviterName} added you to Sedibeng Events as ${roleLabel}${forEvents}.\n\nSet up your account: ${url}\n\nThis invite link works once and expires 7 days after it was sent.`
}
