import type { Metadata } from 'next'
import { AuthFrame, Brand } from '@/components/admin/auth-frame'
import { ResetPasswordForm } from './reset-password-form'

export const metadata: Metadata = { title: 'Reset password · Sedibeng Events' }

export default function ResetPasswordPage() {
  return (
    <AuthFrame>
      <Brand subtitle="Organiser sign-in" />
      <ResetPasswordForm />
    </AuthFrame>
  )
}
