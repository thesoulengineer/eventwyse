import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { TableSkeleton } from '@/components/admin/table-skeleton'
import { loadEvent } from '../../load'
import { MessagesView } from './messages-view'

export default function MessagesPage(props: PageProps<'/admin/events/[id]/messages'>) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Messages params={props.params} />
    </Suspense>
  )
}

async function Messages({ params }: { params: PageProps<'/admin/events/[id]/messages'>['params'] }) {
  const { id } = await params
  const event = await loadEvent(id)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('effective_message_templates', { p_event_id: id })
  if (error) throw new Error(error.message)
  return (
    <MessagesView
      eventId={id}
      eventTitle={event.title}
      reminderHours={event.reminder_hours}
      transport={event.transport_enabled}
      templates={(data ?? []).filter((t) => t.channel === 'email')}
    />
  )
}
