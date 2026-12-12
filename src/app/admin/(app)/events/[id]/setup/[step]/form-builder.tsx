'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageHeader } from '@/components/admin/page-header'
import { WizardStepper } from '@/components/admin/wizard-stepper'
import { cn } from '@/lib/utils'
import type { Database } from '@/types/supabase'
import { addQuestion, deleteQuestion, reorderQuestions, updateQuestion } from '../../../actions'
import { Section, Toggle } from '../../../basics-form'

type QuestionType = Database['public']['Enums']['question_type']
type ShowIf = { question_id: string; equals: string | boolean } | null

export type Question = {
  id: string
  label: string
  help_text: string | null
  type: QuestionType
  options: string[] | null
  required: boolean
  show_if: ShowIf
  sort_order: number
  is_dietary: boolean
  answered: boolean
}

export const TYPE_LABEL: Record<QuestionType, string> = {
  short_text: 'Short text',
  long_text: 'Long text',
  single_choice: 'Single choice',
  multiple_choice: 'Multiple choice',
  yes_no: 'Yes / No',
  date: 'Date',
  number: 'Number',
  file: 'File upload',
}
const TYPES = Object.keys(TYPE_LABEL) as QuestionType[]
const CHOICE: QuestionType[] = ['single_choice', 'multiple_choice']
const DIETARY_OK: QuestionType[] = ['single_choice', 'multiple_choice', 'short_text']
/** Questions another one can depend on ("Show only if … is …"). */
const CONDITION_OK: QuestionType[] = ['single_choice', 'yes_no']

const ALWAYS_ASKED = [
  ['Full name', 'From account'],
  ['Email', 'From account'],
  ['WhatsApp number', 'From account'],
  ['Date of birth', 'Date'],
  ['Gender', 'Female / Male'],
  ['Home church', 'Church list or typed'],
] as const

type Patch = Partial<Pick<Question, 'label' | 'help_text' | 'type' | 'options' | 'required' | 'is_dietary' | 'show_if'>>

export function FormBuilder({ eventId, draft, initial }: { eventId: string; draft: boolean; initial: Question[] }) {
  const [questions, setQuestions] = useState(initial)
  const [selected, setSelected] = useState<string | null>(initial[0]?.id ?? null)
  const [announce, setAnnounce] = useState('')
  const [saving, setSaving] = useState(0)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const pending = useRef(new Map<string, Patch>())

  const current = questions.find((q) => q.id === selected) ?? null

  async function run<T extends { ok: boolean }>(p: Promise<T>): Promise<T> {
    setSaving((n) => n + 1)
    try {
      const r = await p
      if (!r.ok) toast.error((r as unknown as { error: string }).error)
      return r
    } finally {
      setSaving((n) => n - 1)
    }
  }

  function flush(id: string) {
    const patch = { ...pending.current.get(id) }
    pending.current.delete(id)
    timers.current.delete(id)
    // A blank label isn't saved: the editor shows the error until it's filled in.
    if (patch.label !== undefined && !patch.label.trim()) delete patch.label
    if (Object.keys(patch).length) void run(updateQuestion(eventId, id, patch))
  }

  /** Update locally at once; save after a pause (typing) or straight away (switches, selects). */
  function patch(id: string, p: Patch, { wait = 0 }: { wait?: number } = {}) {
    setQuestions((qs) =>
      qs.map((q) => {
        if (q.id === id) return { ...q, ...p }
        // Only one question feeds the kitchen totals.
        if (p.is_dietary && q.is_dietary) return { ...q, is_dietary: false }
        return q
      }),
    )
    pending.current.set(id, { ...pending.current.get(id), ...p })
    const t = timers.current.get(id)
    if (t) clearTimeout(t)
    timers.current.set(
      id,
      setTimeout(() => flush(id), wait),
    )
  }

  // Save anything still waiting when leaving the page.
  useEffect(() => {
    const timersMap = timers.current
    const pendingMap = pending.current
    return () => {
      for (const id of [...timersMap.keys()]) {
        clearTimeout(timersMap.get(id))
        const p = pendingMap.get(id)
        if (p && (p.label === undefined || p.label.trim())) void updateQuestion(eventId, id, p)
      }
    }
  }, [eventId])

  async function add(type: QuestionType) {
    const r = await run(addQuestion(eventId, type))
    if (!r.ok) return
    const q: Question = {
      id: r.data.id,
      type,
      label: type === 'yes_no' ? 'New yes / no question' : type === 'date' ? 'New date question' : type === 'number' ? 'New number question' : type === 'file' ? 'Upload a file' : 'New question',
      help_text: null,
      options: CHOICE.includes(type) ? ['Option 1', 'Option 2'] : null,
      required: false,
      show_if: null,
      sort_order: (questions.at(-1)?.sort_order ?? 0) + 1,
      is_dietary: false,
      answered: false,
    }
    setQuestions((qs) => [...qs, q])
    setSelected(q.id)
    setTimeout(() => document.getElementById('q-label')?.focus(), 50)
  }

  async function remove(id: string) {
    const r = await run(deleteQuestion(eventId, id))
    if (!r.ok) return
    setQuestions((qs) => qs.filter((q) => q.id !== id).map((q) => (q.show_if?.question_id === id ? { ...q, show_if: null } : q)))
    setSelected((s) => (s === id ? null : s))
    toast.success('Question deleted.')
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= questions.length || from === to) return
    const next = arrayMove(questions, from, to)
    // A question can only depend on an earlier one: moving it above its condition clears the condition.
    const fixed = next.map((q, i) =>
      q.show_if && next.findIndex((x) => x.id === q.show_if!.question_id) > i ? { ...q, show_if: null } : q,
    )
    for (const q of fixed) {
      const before = next.find((x) => x.id === q.id)
      if (before?.show_if && !q.show_if) patch(q.id, { show_if: null })
    }
    setQuestions(fixed)
    setAnnounce(`${next[to].label} moved to position ${to + 1} of ${next.length}.`)
    void run(reorderQuestions(eventId, fixed.map((q) => q.id)))
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return
    move(
      questions.findIndex((q) => q.id === e.active.id),
      questions.findIndex((q) => q.id === e.over!.id),
    )
  }

  return (
    <>
      <PageHeader
        title="Registration form"
        description={`Step 2 of 5 · ${saving ? 'saving…' : draft ? 'saved as draft' : 'saved'}`}
        actions={
          <>
            <Button asChild variant="outline" className="h-10 px-3.5 text-sm">
              <Link href={`/admin/events/${eventId}/setup/1`}>← Back</Link>
            </Button>
            <Button asChild className="h-10 px-3.5 text-sm">
              <Link href={`/admin/events/${eventId}/setup/5`}>Continue →</Link>
            </Button>
          </>
        }
      />
      <div className="grid items-start gap-5 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_320px]">
        <WizardStepper current={2} eventId={eventId} />
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Always asked" action={<span className="text-[13px] text-neutral-500">Needed for tickets, duplicate checks and age.</span>}>
            <ul className="flex flex-col divide-y divide-neutral-100">
              {ALWAYS_ASKED.map(([label, source]) => (
                <li key={label} className="flex items-center justify-between py-2 text-sm">
                  <span>{label}</span>
                  <span className="text-[13px] text-neutral-500">{source}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="This event’s questions" description="Shown on step 2 of registration.">
            {questions.length === 0 ? (
              <p className="rounded-md border border-dashed border-neutral-300 p-4 text-[13px] text-neutral-600">
                No extra questions. Attendees will only fill in the always-asked details.
              </p>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={questions.map((q) => q.id)} strategy={verticalListSortingStrategy}>
                  <ol className="flex flex-col gap-1.5" aria-label="Event questions" aria-describedby="reorder-hint">
                    {questions.map((q, i) => (
                      <SortableRow
                        key={q.id}
                        q={q}
                        selected={q.id === selected}
                        onSelect={() => setSelected(q.id)}
                        onKeyDown={(e) => {
                          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                          e.preventDefault()
                          move(i, e.key === 'ArrowUp' ? i - 1 : i + 1)
                          setTimeout(() => document.getElementById(`q-row-${q.id}`)?.focus(), 0)
                        }}
                      />
                    ))}
                  </ol>
                </SortableContext>
              </DndContext>
            )}
            <p id="reorder-hint" className="sr-only">
              To reorder, focus a question and press Alt with the up or down arrow.
            </p>
            <div aria-live="polite" className="sr-only">
              {announce}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" className="h-9 self-start px-3 text-[13px]">
                  <Plus aria-hidden /> Add a question
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {TYPES.map((t) => (
                  <DropdownMenuItem key={t} onSelect={() => void add(t)}>
                    {TYPE_LABEL[t]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </Section>
        </div>

        <aside aria-label="Edit question" className="lg:col-start-2 xl:col-start-auto">
          {current ? (
            <Editor
              key={current.id}
              q={current}
              earlier={questions.slice(0, questions.findIndex((x) => x.id === current.id)).filter((x) => CONDITION_OK.includes(x.type))}
              onPatch={(p, wait) => patch(current.id, p, { wait })}
              onDelete={() => remove(current.id)}
            />
          ) : (
            <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-5 text-[13px] text-neutral-600">
              {questions.length ? 'Choose a question to edit it.' : 'Add a question to edit it here.'}
            </div>
          )}
        </aside>
      </div>
    </>
  )
}

function SortableRow({
  q,
  selected,
  onSelect,
  onKeyDown,
}: {
  q: Question
  selected: boolean
  onSelect: () => void
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: q.id })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'flex items-stretch rounded-md border bg-white',
        selected ? 'border-neutral-900 ring-1 ring-neutral-900' : 'border-neutral-200',
        isDragging && 'z-10 shadow-md',
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Drag to reorder ${q.label}`}
        className="flex w-8 shrink-0 cursor-grab items-center justify-center text-neutral-400 hover:text-neutral-700"
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        id={`q-row-${q.id}`}
        onClick={onSelect}
        onKeyDown={onKeyDown}
        aria-current={selected ? 'true' : undefined}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 py-2 pr-3 text-left"
      >
        <span className="w-full truncate text-sm font-medium">{q.label}</span>
        <span className="text-xs text-neutral-500">
          {TYPE_LABEL[q.type]} · {q.required ? 'Required' : 'Optional'}
          {q.show_if ? ' · Conditional' : ''}
          {q.is_dietary ? ' · Kitchen totals' : ''}
        </span>
      </button>
    </li>
  )
}

function Editor({
  q,
  earlier,
  onPatch,
  onDelete,
}: {
  q: Question
  earlier: Question[]
  onPatch: (p: Patch, wait?: number) => void
  onDelete: () => void
}) {
  const [newOption, setNewOption] = useState('')
  const [optionError, setOptionError] = useState<string | null>(null)
  const parent = earlier.find((x) => x.id === q.show_if?.question_id) ?? null

  function setOptions(options: string[]) {
    if (options.length < 2) return setOptionError('Keep at least two options.')
    if (new Set(options.map((o) => o.trim().toLowerCase())).size !== options.length) return setOptionError('Each option must be different.')
    setOptionError(null)
    onPatch({ options })
  }

  function addOption() {
    const v = newOption.trim()
    if (!v) return
    setOptions([...(q.options ?? []), v])
    setNewOption('')
  }

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">Edit question</h2>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="outline" className="h-8 px-3 text-[13px] text-red-700" disabled={q.answered}>
              Delete
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this question?</AlertDialogTitle>
              <AlertDialogDescription>“{q.label}” comes off the registration form.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction onClick={onDelete} className="bg-red-700 hover:bg-red-800">
                Delete question
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {q.answered ? <p className="-mt-2 text-[13px] text-neutral-500">People have answered this. Make it optional instead.</p> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="q-label" className="text-sm font-medium">
          Question
        </label>
        <Input
          id="q-label"
          maxLength={120}
          value={q.label}
          onChange={(e) => onPatch({ label: e.target.value }, 600)}
          aria-invalid={!q.label.trim()}
        />
        {!q.label.trim() ? <p className="text-[13px] text-red-700">Enter the question.</p> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="q-type" className="text-sm font-medium">
          Answer type
        </label>
        <Select
          value={q.type}
          disabled={q.answered}
          onValueChange={(v) => {
            const type = v as QuestionType
            onPatch({
              type,
              options: CHOICE.includes(type) ? (q.options?.length ? q.options : ['Option 1', 'Option 2']) : null,
              is_dietary: q.is_dietary && DIETARY_OK.includes(type),
            })
          }}
        >
          <SelectTrigger id="q-type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {TYPE_LABEL[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {q.answered ? <p className="text-[13px] text-neutral-500">Locked: people have already answered</p> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="q-help" className="text-sm font-medium">
          Help text
        </label>
        <Input
          id="q-help"
          placeholder="Optional"
          maxLength={300}
          value={q.help_text ?? ''}
          onChange={(e) => onPatch({ help_text: e.target.value || null }, 600)}
        />
      </div>

      {CHOICE.includes(q.type) ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium">Options</legend>
          <ul className="flex flex-wrap gap-1.5">
            {(q.options ?? []).map((o, i) => (
              <li key={`${o}-${i}`} className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-neutral-50 py-0.5 pr-1 pl-2.5 text-[13px]">
                {o}
                <button
                  type="button"
                  aria-label={`Remove option ${o}`}
                  onClick={() => setOptions((q.options ?? []).filter((_, j) => j !== i))}
                  className="flex size-5 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-200"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <label htmlFor="q-new-option" className="sr-only">
              New option
            </label>
            <Input
              id="q-new-option"
              placeholder="New option"
              maxLength={80}
              value={newOption}
              onChange={(e) => setNewOption(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addOption()
                }
              }}
            />
            <Button type="button" variant="outline" className="h-9 shrink-0 px-3 text-[13px]" onClick={addOption}>
              + Add option
            </Button>
          </div>
          {optionError ? (
            <p role="alert" className="text-[13px] text-red-700">
              {optionError}
            </p>
          ) : null}
        </fieldset>
      ) : null}

      <Toggle id="q-required" label="Required" checked={q.required} onChange={(v) => onPatch({ required: v })} />
      {DIETARY_OK.includes(q.type) ? (
        <Toggle
          id="q-dietary"
          label="Kitchen totals"
          hint="Totals these answers for the kitchen. One question per event."
          checked={q.is_dietary}
          onChange={(v) => onPatch({ is_dietary: v })}
        />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="q-show-if" className="text-sm font-medium">
          Show only if
        </label>
        <Select
          value={q.show_if?.question_id ?? 'always'}
          onValueChange={(v) => {
            if (v === 'always') return onPatch({ show_if: null })
            const p = earlier.find((x) => x.id === v)!
            onPatch({ show_if: { question_id: v, equals: p.type === 'yes_no' ? true : (p.options?.[0] ?? '') } })
          }}
        >
          <SelectTrigger id="q-show-if" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="always">Always show</SelectItem>
            {earlier.map((x) => (
              <SelectItem key={x.id} value={x.id}>
                When “{x.label}” is…
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {parent ? (
          <>
            <label htmlFor="q-show-if-answer" className="sr-only">
              Answer
            </label>
            <Select
              value={String(q.show_if!.equals)}
              onValueChange={(v) =>
                onPatch({ show_if: { question_id: parent.id, equals: parent.type === 'yes_no' ? v === 'true' : v } })
              }
            >
              <SelectTrigger id="q-show-if-answer" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {parent.type === 'yes_no' ? (
                  <>
                    <SelectItem value="true">Yes</SelectItem>
                    <SelectItem value="false">No</SelectItem>
                  </>
                ) : (
                  (parent.options ?? []).map((o) => (
                    <SelectItem key={o} value={o}>
                      {o}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </>
        ) : earlier.length === 0 ? (
          <p className="text-[13px] text-neutral-500">Add a yes / no or single-choice question above this one to make it conditional.</p>
        ) : null}
      </div>
    </div>
  )
}
