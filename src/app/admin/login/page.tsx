import type { Metadata } from 'next'
import { Suspense } from 'react'
import { AuthFrame, Brand } from '@/components/admin/auth-frame'
import { LoginFlow } from './login-flow'

export const metadata: Metadata = { title: 'Sign in · Sedibeng Events' }

export default function LoginPage() {
  return (
    <AuthFrame width={400}>
      <Brand subtitle="Organiser sign-in" />
      <Suspense fallback={<div className="h-80 rounded-lg border border-neutral-200 bg-white" />}>
        <LoginFlow />
      </Suspense>
      <div className="flex flex-col gap-1 text-[13px] text-neutral-500">
        <p>Got an invite? Open the link in your email to set up your account.</p>
        <p>Attendees sign in on the event page, not here.</p>
      </div>
    </AuthFrame>
  )
}
