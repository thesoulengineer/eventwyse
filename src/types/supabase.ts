
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "accommodation_blocks": {
                  Row: {
                    "capacity": number,"created_at": string,"gender": Database["public"]['Enums']["gender"] | null,"id": string,"name": string,"option_id": string,"sort_order": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capacity": number,"created_at"?: string,"gender"?: Database["public"]['Enums']["gender"] | null,"id"?: string,"name": string,"option_id": string,"sort_order"?: number,"updated_at"?: string
                  }
                  Update: {
                    "capacity"?: number,"created_at"?: string,"gender"?: Database["public"]['Enums']["gender"] | null,"id"?: string,"name"?: string,"option_id"?: string,"sort_order"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "accommodation_blocks_option_id_fkey"
      columns: ["option_id"]
isOneToOne: false
      referencedRelation: "accommodation_options"
      referencedColumns: ["id"]
    }
                  ]
                },"accommodation_options": {
                  Row: {
                    "capacity": number | null,"created_at": string,"event_id": string,"gender_rule": Database["public"]['Enums']["gender_rule"],"id": string,"name": string,"price": number,"sort_order": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capacity"?: number | null,"created_at"?: string,"event_id": string,"gender_rule"?: Database["public"]['Enums']["gender_rule"],"id"?: string,"name": string,"price"?: number,"sort_order"?: number,"updated_at"?: string
                  }
                  Update: {
                    "capacity"?: number | null,"created_at"?: string,"event_id"?: string,"gender_rule"?: Database["public"]['Enums']["gender_rule"],"id"?: string,"name"?: string,"price"?: number,"sort_order"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "accommodation_options_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accommodation_options_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"answers": {
                  Row: {
                    "question_id": string,"registration_id": string,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "question_id": string,"registration_id": string,"value": NonNullable<Json>
                  }
                  Update: {
                    "question_id"?: string,"registration_id"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "answers_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "event_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "answers_registration_fk"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "answers_registration_fk"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"at": string,"details": NonNullable<Json>,"event_id": string | null,"id": number,"target_id": string | null,"target_type": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"at"?: string,"details"?: NonNullable<Json>,"event_id"?: string | null,"id"?: never,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"at"?: string,"details"?: NonNullable<Json>,"event_id"?: string | null,"id"?: never,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_log_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_log_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"bed_assignments": {
                  Row: {
                    "assigned_at": string,"assigned_by": string | null,"bed_number": number,"block_id": string,"registration_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"bed_number": number,"block_id": string,"registration_id": string
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"bed_number"?: number,"block_id"?: string,"registration_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bed_assignments_assigned_by_fkey"
      columns: ["assigned_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bed_assignments_block_id_fkey"
      columns: ["block_id"]
isOneToOne: false
      referencedRelation: "accommodation_blocks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bed_assignments_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: true
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "bed_assignments_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: true
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                },"bus_held_seats": {
                  Row: {
                    "bus_id": string,"created_at": string,"note": string | null,"seat_number": number
                  }
                  ComputedFields: never
                  Insert: {
                    "bus_id": string,"created_at"?: string,"note"?: string | null,"seat_number": number
                  }
                  Update: {
                    "bus_id"?: string,"created_at"?: string,"note"?: string | null,"seat_number"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "bus_held_seats_bus_id_fkey"
      columns: ["bus_id"]
isOneToOne: false
      referencedRelation: "buses"
      referencedColumns: ["id"]
    }
                  ]
                },"buses": {
                  Row: {
                    "conductor_name": string | null,"conductor_phone": string | null,"created_at": string,"departed_at": string | null,"departed_by": string | null,"departs_at": string | null,"event_id": string,"id": string,"name": string,"pickup_point": string | null,"plate": string | null,"rows": number,"seat_count": number | null,"seats_left": number,"seats_right": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "conductor_name"?: string | null,"conductor_phone"?: string | null,"created_at"?: string,"departed_at"?: string | null,"departed_by"?: string | null,"departs_at"?: string | null,"event_id": string,"id"?: string,"name": string,"pickup_point"?: string | null,"plate"?: string | null,"rows": number,"seat_count"?: never,"seats_left": number,"seats_right": number,"updated_at"?: string
                  }
                  Update: {
                    "conductor_name"?: string | null,"conductor_phone"?: string | null,"created_at"?: string,"departed_at"?: string | null,"departed_by"?: string | null,"departs_at"?: string | null,"event_id"?: string,"id"?: string,"name"?: string,"pickup_point"?: string | null,"plate"?: string | null,"rows"?: number,"seat_count"?: never,"seats_left"?: number,"seats_right"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "buses_departed_by_fkey"
      columns: ["departed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "buses_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "buses_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"churches": {
                  Row: {
                    "created_at": string,"id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"event_questions": {
                  Row: {
                    "created_at": string,"event_id": string,"help_text": string | null,"id": string,"is_dietary": boolean,"label": string,"options": Json | null,"required": boolean,"show_if": Json | null,"sort_order": number,"type": Database["public"]['Enums']["question_type"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"help_text"?: string | null,"id"?: string,"is_dietary"?: boolean,"label": string,"options"?: Json | null,"required"?: boolean,"show_if"?: Json | null,"sort_order"?: number,"type": Database["public"]['Enums']["question_type"],"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"help_text"?: string | null,"id"?: string,"is_dietary"?: boolean,"label"?: string,"options"?: Json | null,"required"?: boolean,"show_if"?: Json | null,"sort_order"?: number,"type"?: Database["public"]['Enums']["question_type"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_questions_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_questions_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"event_staff": {
                  Row: {
                    "created_at": string,"event_id": string,"profile_id": string,"stations": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"profile_id": string,"stations"?: (string)[]
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"profile_id"?: string,"stations"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_staff_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_staff_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_staff_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"events": {
                  Row: {
                    "add_ons_close_at": string | null,"allow_walk_ins": boolean,"bank_account": string | null,"bank_name": string | null,"bus_price": number,"capacity": number,"cover_path": string | null,"created_at": string,"created_by": string | null,"description": string | null,"ends_at": string | null,"id": string,"logo_path": string | null,"next_reg_number": number,"phase": Database["public"]['Enums']["event_phase"],"price": number,"registration_closes_at": string | null,"registration_opens_at": string | null,"reminder_hours": number,"requires_approval": boolean,"seat_changes_staff_only": boolean,"seat_holds_on": boolean,"seat_self_pick": boolean,"slug": string,"starts_at": string,"time_to_pay_hours": number,"title": string,"transport_enabled": boolean,"updated_at": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "add_ons_close_at"?: string | null,"allow_walk_ins"?: boolean,"bank_account"?: string | null,"bank_name"?: string | null,"bus_price"?: number,"capacity": number,"cover_path"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"ends_at"?: string | null,"id"?: string,"logo_path"?: string | null,"next_reg_number"?: number,"phase"?: Database["public"]['Enums']["event_phase"],"price"?: number,"registration_closes_at"?: string | null,"registration_opens_at"?: string | null,"reminder_hours"?: number,"requires_approval"?: boolean,"seat_changes_staff_only"?: boolean,"seat_holds_on"?: boolean,"seat_self_pick"?: boolean,"slug": string,"starts_at": string,"time_to_pay_hours"?: number,"title": string,"transport_enabled"?: boolean,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "add_ons_close_at"?: string | null,"allow_walk_ins"?: boolean,"bank_account"?: string | null,"bank_name"?: string | null,"bus_price"?: number,"capacity"?: number,"cover_path"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"ends_at"?: string | null,"id"?: string,"logo_path"?: string | null,"next_reg_number"?: number,"phase"?: Database["public"]['Enums']["event_phase"],"price"?: number,"registration_closes_at"?: string | null,"registration_opens_at"?: string | null,"reminder_hours"?: number,"requires_approval"?: boolean,"seat_changes_staff_only"?: boolean,"seat_holds_on"?: boolean,"seat_self_pick"?: boolean,"slug"?: string,"starts_at"?: string,"time_to_pay_hours"?: number,"title"?: string,"transport_enabled"?: boolean,"updated_at"?: string,"venue"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "events_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"gate_checkins": {
                  Row: {
                    "registration_id": string,"scanned_at": string,"scanner_id": string,"staff_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "registration_id": string,"scanned_at": string,"scanner_id": string,"staff_id"?: string | null
                  }
                  Update: {
                    "registration_id"?: string,"scanned_at"?: string,"scanner_id"?: string,"staff_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "gate_checkins_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: true
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "gate_checkins_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: true
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "gate_checkins_staff_id_fkey"
      columns: ["staff_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"help_desk_cases": {
                  Row: {
                    "details": NonNullable<Json>,"event_id": string,"id": string,"kind": Database["public"]['Enums']["help_desk_kind"],"notes": string | null,"opened_at": string,"opened_by": string | null,"registration_id": string | null,"resolved_at": string | null,"resolved_by": string | null,"status": Database["public"]['Enums']["help_desk_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "details"?: NonNullable<Json>,"event_id": string,"id"?: string,"kind": Database["public"]['Enums']["help_desk_kind"],"notes"?: string | null,"opened_at"?: string,"opened_by"?: string | null,"registration_id"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["help_desk_status"]
                  }
                  Update: {
                    "details"?: NonNullable<Json>,"event_id"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["help_desk_kind"],"notes"?: string | null,"opened_at"?: string,"opened_by"?: string | null,"registration_id"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["help_desk_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "help_desk_cases_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "help_desk_cases_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "help_desk_cases_opened_by_fkey"
      columns: ["opened_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "help_desk_cases_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "help_desk_cases_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "help_desk_cases_resolved_by_fkey"
      columns: ["resolved_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"meal_package_slots": {
                  Row: {
                    "meal_slot_id": string,"package_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "meal_slot_id": string,"package_id": string
                  }
                  Update: {
                    "meal_slot_id"?: string,"package_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "meal_package_slots_meal_slot_id_fkey"
      columns: ["meal_slot_id"]
isOneToOne: false
      referencedRelation: "meal_slots"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meal_package_slots_package_id_fkey"
      columns: ["package_id"]
isOneToOne: false
      referencedRelation: "meal_packages"
      referencedColumns: ["id"]
    }
                  ]
                },"meal_packages": {
                  Row: {
                    "created_at": string,"event_id": string,"id": string,"name": string,"price": number,"sort_order": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"id"?: string,"name": string,"price"?: number,"sort_order"?: number,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"id"?: string,"name"?: string,"price"?: number,"sort_order"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "meal_packages_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meal_packages_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"meal_servings": {
                  Row: {
                    "meal_slot_id": string,"registration_id": string,"scanner_id": string,"served_at": string,"staff_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "meal_slot_id": string,"registration_id": string,"scanner_id": string,"served_at": string,"staff_id"?: string | null
                  }
                  Update: {
                    "meal_slot_id"?: string,"registration_id"?: string,"scanner_id"?: string,"served_at"?: string,"staff_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "meal_servings_meal_slot_id_fkey"
      columns: ["meal_slot_id"]
isOneToOne: false
      referencedRelation: "meal_slots"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meal_servings_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "meal_servings_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meal_servings_staff_id_fkey"
      columns: ["staff_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"meal_slots": {
                  Row: {
                    "created_at": string,"day": string,"event_id": string,"id": string,"meal": Database["public"]['Enums']["meal_type"]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"day": string,"event_id": string,"id"?: string,"meal": Database["public"]['Enums']["meal_type"]
                  }
                  Update: {
                    "created_at"?: string,"day"?: string,"event_id"?: string,"id"?: string,"meal"?: Database["public"]['Enums']["meal_type"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "meal_slots_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meal_slots_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"message_queue": {
                  Row: {
                    "attempts": number,"channel": Database["public"]['Enums']["message_channel"],"created_at": string,"error": string | null,"event_id": string | null,"id": string,"profile_id": string | null,"registration_id": string | null,"send_after": string,"sent_at": string | null,"status": Database["public"]['Enums']["message_status"],"template_key": Database["public"]['Enums']["message_key"],"variables": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"channel": Database["public"]['Enums']["message_channel"],"created_at"?: string,"error"?: string | null,"event_id"?: string | null,"id"?: string,"profile_id"?: string | null,"registration_id"?: string | null,"send_after"?: string,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["message_status"],"template_key": Database["public"]['Enums']["message_key"],"variables"?: NonNullable<Json>
                  }
                  Update: {
                    "attempts"?: number,"channel"?: Database["public"]['Enums']["message_channel"],"created_at"?: string,"error"?: string | null,"event_id"?: string | null,"id"?: string,"profile_id"?: string | null,"registration_id"?: string | null,"send_after"?: string,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["message_status"],"template_key"?: Database["public"]['Enums']["message_key"],"variables"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_queue_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_queue_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_queue_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_queue_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "message_queue_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                },"message_templates": {
                  Row: {
                    "auto_send": boolean,"body": string,"channel": Database["public"]['Enums']["message_channel"],"created_at": string,"event_id": string | null,"id": string,"key": Database["public"]['Enums']["message_key"],"subject": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_send"?: boolean,"body": string,"channel": Database["public"]['Enums']["message_channel"],"created_at"?: string,"event_id"?: string | null,"id"?: string,"key": Database["public"]['Enums']["message_key"],"subject"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "auto_send"?: boolean,"body"?: string,"channel"?: Database["public"]['Enums']["message_channel"],"created_at"?: string,"event_id"?: string | null,"id"?: string,"key"?: Database["public"]['Enums']["message_key"],"subject"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_templates_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_templates_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"payments": {
                  Row: {
                    "amount_due": number,"created_at": string,"due_at": string | null,"id": string,"kind": Database["public"]['Enums']["payment_kind"],"line_items": NonNullable<Json>,"method": Database["public"]['Enums']["payment_method"] | null,"reference": string,"registration_id": string,"remaining_seconds_at_submit": number | null,"reminder_queued_at": string | null,"status": Database["public"]['Enums']["payment_status"],"target_accommodation_option_id": string | null,"target_meal_package_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_due": number,"created_at"?: string,"due_at"?: string | null,"id"?: string,"kind": Database["public"]['Enums']["payment_kind"],"line_items": NonNullable<Json>,"method"?: Database["public"]['Enums']["payment_method"] | null,"reference": string,"registration_id": string,"remaining_seconds_at_submit"?: number | null,"reminder_queued_at"?: string | null,"status"?: Database["public"]['Enums']["payment_status"],"target_accommodation_option_id"?: string | null,"target_meal_package_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "amount_due"?: number,"created_at"?: string,"due_at"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["payment_kind"],"line_items"?: NonNullable<Json>,"method"?: Database["public"]['Enums']["payment_method"] | null,"reference"?: string,"registration_id"?: string,"remaining_seconds_at_submit"?: number | null,"reminder_queued_at"?: string | null,"status"?: Database["public"]['Enums']["payment_status"],"target_accommodation_option_id"?: string | null,"target_meal_package_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "payments_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_target_accommodation_option_id_fkey"
      columns: ["target_accommodation_option_id"]
isOneToOne: false
      referencedRelation: "accommodation_options"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_target_meal_package_id_fkey"
      columns: ["target_meal_package_id"]
isOneToOne: false
      referencedRelation: "meal_packages"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"date_of_birth": string | null,"email": string | null,"full_name": string | null,"gender": Database["public"]['Enums']["gender"] | null,"home_church": string | null,"id": string,"staff_role": Database["public"]['Enums']["staff_role"] | null,"updated_at": string,"whatsapp": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"date_of_birth"?: string | null,"email"?: string | null,"full_name"?: string | null,"gender"?: Database["public"]['Enums']["gender"] | null,"home_church"?: string | null,"id": string,"staff_role"?: Database["public"]['Enums']["staff_role"] | null,"updated_at"?: string,"whatsapp"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"date_of_birth"?: string | null,"email"?: string | null,"full_name"?: string | null,"gender"?: Database["public"]['Enums']["gender"] | null,"home_church"?: string | null,"id"?: string,"staff_role"?: Database["public"]['Enums']["staff_role"] | null,"updated_at"?: string,"whatsapp"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"proofs": {
                  Row: {
                    "amount": number,"id": string,"payment_id": string,"rejection_reason": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"status": Database["public"]['Enums']["proof_status"],"storage_path": string,"uploaded_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"id"?: string,"payment_id": string,"rejection_reason"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: Database["public"]['Enums']["proof_status"],"storage_path": string,"uploaded_at"?: string
                  }
                  Update: {
                    "amount"?: number,"id"?: string,"payment_id"?: string,"rejection_reason"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: Database["public"]['Enums']["proof_status"],"storage_path"?: string,"uploaded_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "proofs_payment_id_fkey"
      columns: ["payment_id"]
isOneToOne: false
      referencedRelation: "payments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "proofs_payment_id_fkey"
      columns: ["payment_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["payment_id"]
    },{
      foreignKeyName: "proofs_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"registration_notes": {
                  Row: {
                    "author_id": string | null,"body": string,"created_at": string,"id": string,"registration_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"body": string,"created_at"?: string,"id"?: string,"registration_id": string
                  }
                  Update: {
                    "author_id"?: string | null,"body"?: string,"created_at"?: string,"id"?: string,"registration_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "registration_notes_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_notes_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "registration_notes_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                },"registrations": {
                  Row: {
                    "accommodation_option_id": string | null,"accommodation_paid": number,"badge_role": Database["public"]['Enums']["badge_role"],"bus_paid": number,"confirmed_at": string | null,"created_at": string,"date_of_birth": string,"event_id": string,"full_name": string,"gender": Database["public"]['Enums']["gender"],"guardian_name": string | null,"guardian_phone": string | null,"home_church": string | null,"id": string,"is_walk_in": boolean,"meal_package_id": string | null,"meals_paid": number,"reg_number": number,"status": Database["public"]['Enums']["registration_status"],"ticket_token": string | null,"updated_at": string,"user_id": string | null,"wants_bus": boolean,"whatsapp": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accommodation_option_id"?: string | null,"accommodation_paid"?: number,"badge_role"?: Database["public"]['Enums']["badge_role"],"bus_paid"?: number,"confirmed_at"?: string | null,"created_at"?: string,"date_of_birth": string,"event_id": string,"full_name": string,"gender": Database["public"]['Enums']["gender"],"guardian_name"?: string | null,"guardian_phone"?: string | null,"home_church"?: string | null,"id"?: string,"is_walk_in"?: boolean,"meal_package_id"?: string | null,"meals_paid"?: number,"reg_number": number,"status": Database["public"]['Enums']["registration_status"],"ticket_token"?: string | null,"updated_at"?: string,"user_id"?: string | null,"wants_bus"?: boolean,"whatsapp": string
                  }
                  Update: {
                    "accommodation_option_id"?: string | null,"accommodation_paid"?: number,"badge_role"?: Database["public"]['Enums']["badge_role"],"bus_paid"?: number,"confirmed_at"?: string | null,"created_at"?: string,"date_of_birth"?: string,"event_id"?: string,"full_name"?: string,"gender"?: Database["public"]['Enums']["gender"],"guardian_name"?: string | null,"guardian_phone"?: string | null,"home_church"?: string | null,"id"?: string,"is_walk_in"?: boolean,"meal_package_id"?: string | null,"meals_paid"?: number,"reg_number"?: number,"status"?: Database["public"]['Enums']["registration_status"],"ticket_token"?: string | null,"updated_at"?: string,"user_id"?: string | null,"wants_bus"?: boolean,"whatsapp"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "registrations_accommodation_option_id_fkey"
      columns: ["accommodation_option_id"]
isOneToOne: false
      referencedRelation: "accommodation_options"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registrations_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registrations_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registrations_meal_package_id_fkey"
      columns: ["meal_package_id"]
isOneToOne: false
      referencedRelation: "meal_packages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registrations_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scanner_devices": {
                  Row: {
                    "event_id": string,"last_seen_at": string | null,"last_sync_at": string | null,"pending_scans": number,"scanner_id": string,"snapshot_at": string | null,"staff_id": string | null,"station": Database["public"]['Enums']["scan_kind"] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"last_seen_at"?: string | null,"last_sync_at"?: string | null,"pending_scans"?: number,"scanner_id": string,"snapshot_at"?: string | null,"staff_id"?: string | null,"station"?: Database["public"]['Enums']["scan_kind"] | null
                  }
                  Update: {
                    "event_id"?: string,"last_seen_at"?: string | null,"last_sync_at"?: string | null,"pending_scans"?: number,"scanner_id"?: string,"snapshot_at"?: string | null,"staff_id"?: string | null,"station"?: Database["public"]['Enums']["scan_kind"] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "scanner_devices_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scanner_devices_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scanner_devices_staff_id_fkey"
      columns: ["staff_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scans": {
                  Row: {
                    "bus_id": string | null,"event_id": string,"id": string,"kind": Database["public"]['Enums']["scan_kind"],"meal_slot_id": string | null,"registration_id": string | null,"response": NonNullable<Json>,"result": string,"scanned_at": string,"scanner_id": string,"staff_id": string | null,"synced_at": string,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bus_id"?: string | null,"event_id": string,"id": string,"kind": Database["public"]['Enums']["scan_kind"],"meal_slot_id"?: string | null,"registration_id"?: string | null,"response": NonNullable<Json>,"result": string,"scanned_at": string,"scanner_id": string,"staff_id"?: string | null,"synced_at"?: string,"token": string
                  }
                  Update: {
                    "bus_id"?: string | null,"event_id"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["scan_kind"],"meal_slot_id"?: string | null,"registration_id"?: string | null,"response"?: NonNullable<Json>,"result"?: string,"scanned_at"?: string,"scanner_id"?: string,"staff_id"?: string | null,"synced_at"?: string,"token"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scans_bus_id_fkey"
      columns: ["bus_id"]
isOneToOne: false
      referencedRelation: "buses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scans_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scans_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scans_meal_slot_id_fkey"
      columns: ["meal_slot_id"]
isOneToOne: false
      referencedRelation: "meal_slots"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scans_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "scans_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scans_staff_id_fkey"
      columns: ["staff_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"seat_assignments": {
                  Row: {
                    "assigned_at": string,"assigned_by": string | null,"boarded_at": string | null,"boarded_scanner": string | null,"bus_id": string,"missed_at": string | null,"registration_id": string,"seat_number": number
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"boarded_at"?: string | null,"boarded_scanner"?: string | null,"bus_id": string,"missed_at"?: string | null,"registration_id": string,"seat_number": number
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"boarded_at"?: string | null,"boarded_scanner"?: string | null,"bus_id"?: string,"missed_at"?: string | null,"registration_id"?: string,"seat_number"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "seat_assignments_assigned_by_fkey"
      columns: ["assigned_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seat_assignments_bus_id_fkey"
      columns: ["bus_id"]
isOneToOne: false
      referencedRelation: "buses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seat_assignments_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: true
      referencedRelation: "pop_review_queue"
      referencedColumns: ["registration_id"]
    },{
      foreignKeyName: "seat_assignments_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: true
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                },"staff_invites": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"created_at": string,"email": string,"event_ids": (string)[],"expires_at": string,"id": string,"invited_by": string | null,"revoked_at": string | null,"staff_role": Database["public"]['Enums']["staff_role"],"stations": (string)[],"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"email": string,"event_ids"?: (string)[],"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"revoked_at"?: string | null,"staff_role": Database["public"]['Enums']["staff_role"],"stations"?: (string)[],"token_hash": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"email"?: string,"event_ids"?: (string)[],"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"revoked_at"?: string | null,"staff_role"?: Database["public"]['Enums']["staff_role"],"stations"?: (string)[],"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_invites_accepted_by_fkey"
      columns: ["accepted_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_invites_invited_by_fkey"
      columns: ["invited_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "pop_review_queue": {
                  Row: {
                    "amount_due": number,"event_id": string,"event_title": string,"full_name": string,"kind": Database["public"]['Enums']["payment_kind"],"line_items": NonNullable<Json>,"payment_id": string,"proof_id": string,"reference": string,"reg_number": string | null,"registration_id": string,"remaining_seconds_at_submit": number | null,"storage_path": string,"uploaded_at": string,"whatsapp": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "registrations_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registrations_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    }
                  ]
                },"public_events": {
                  Row: {
                    "add_ons_close_at": string | null,"bus_price": number,"capacity": number,"description": string | null,"ends_at": string | null,"id": string,"phase": Database["public"]['Enums']["event_phase"],"price": number,"registration_closes_at": string | null,"requires_approval": boolean,"slug": string,"starts_at": string,"time_to_pay_hours": number,"title": string,"transport_enabled": boolean,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "add_ons_close_at"?: string | null,"bus_price"?: number | null,"capacity"?: number | null,"description"?: string | null,"ends_at"?: string | null,"id"?: string | null,"phase"?: Database["public"]['Enums']["event_phase"] | null,"price"?: number | null,"registration_closes_at"?: string | null,"requires_approval"?: boolean | null,"slug"?: string | null,"starts_at"?: string | null,"time_to_pay_hours"?: number | null,"title"?: string | null,"transport_enabled"?: boolean | null,"venue"?: string | null
                         }
                        Update: {
                           "add_ons_close_at"?: string | null,"bus_price"?: number | null,"capacity"?: number | null,"description"?: string | null,"ends_at"?: string | null,"id"?: string | null,"phase"?: Database["public"]['Enums']["event_phase"] | null,"price"?: number | null,"registration_closes_at"?: string | null,"requires_approval"?: boolean | null,"slug"?: string | null,"starts_at"?: string | null,"time_to_pay_hours"?: number | null,"title"?: string | null,"transport_enabled"?: boolean | null,"venue"?: string | null
                         }
                        Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "accept_staff_invite":
{ Args: Record<PropertyKey, never>; Returns: Database["public"]['Enums']["staff_role"]
                           },
"accommodation_availability":
{ Args: { "p_event_id": string }; Returns: {
              "gender_rule": Database["public"]['Enums']["gender_rule"],"name": string,"option_id": string,"places_left": number,"price": number
            }[]
                           },
"accommodation_summary":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"add_registration_note":
{ Args: { "p_body": string,"p_registration_id": string }; Returns: {
              "author_id": string | null,
"body": string,
"created_at": string,
"id": string,
"registration_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "registration_notes"
        isOneToOne: true
        isSetofReturn: false
      } },
"admin_event_summaries":
{ Args: Record<PropertyKey, never>; Returns: {
              "active_registrations": number,"capacity": number,"ends_at": string,"id": string,"oldest_proof_at": string,"phase": Database["public"]['Enums']["event_phase"],"proofs_waiting": number,"slug": string,"staff": Json,"starts_at": string,"title": string,"venue": string
            }[]
                           },
"approval_queue":
{ Args: { "p_event_id": string }; Returns: {
              "accommodation": string,"age": number,"answers_summary": string,"church_unlisted": boolean,"first_time": boolean,"full_name": string,"guardian_name": string,"guardian_phone": string,"home_church": string,"meal_package": string,"reg_number": string,"registered_at": string,"registration_id": string,"under_18": boolean,"wants_bus": boolean
            }[]
                           },
"approve_registration":
{ Args: { "p_approve": boolean,"p_reason"?: string,"p_registration_id": string }; Returns: {
              "accommodation_option_id": string | null,
"accommodation_paid": number,
"badge_role": Database["public"]['Enums']["badge_role"],
"bus_paid": number,
"confirmed_at": string | null,
"created_at": string,
"date_of_birth": string,
"event_id": string,
"full_name": string,
"gender": Database["public"]['Enums']["gender"],
"guardian_name": string | null,
"guardian_phone": string | null,
"home_church": string | null,
"id": string,
"is_walk_in": boolean,
"meal_package_id": string | null,
"meals_paid": number,
"reg_number": number,
"status": Database["public"]['Enums']["registration_status"],
"ticket_token": string | null,
"updated_at": string,
"user_id": string | null,
"wants_bus": boolean,
"whatsapp": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"assign_bed":
{ Args: { "p_bed_number": number,"p_block_id": string,"p_registration_id": string }; Returns: {
              "assigned_at": string,
"assigned_by": string | null,
"bed_number": number,
"block_id": string,
"registration_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "bed_assignments"
        isOneToOne: true
        isSetofReturn: false
      } },
"auto_assign_beds":
{ Args: { "p_event_id": string }; Returns: number
                           },
"badge_list":
{ Args: { "p_event_id": string }; Returns: {
              "badge_role": Database["public"]['Enums']["badge_role"],"full_name": string,"home_church": string,"reg_number": string,"registration_id": string,"ticket_token": string
            }[]
                           },
"beds_waiting":
{ Args: { "p_event_id": string }; Returns: {
              "accommodation": string,"confirmed_at": string,"full_name": string,"gender": Database["public"]['Enums']["gender"],"reg_number": string,"registration_id": string
            }[]
                           },
"block_beds":
{ Args: { "p_block_id": string }; Returns: {
              "bed_number": number,"full_name": string,"gender": Database["public"]['Enums']["gender"],"reg_number": string,"registration_id": string
            }[]
                           },
"broadcast_recipients":
{ Args: { "p_event_id": string,"p_statuses": (Database["public"]['Enums']["registration_status"])[] }; Returns: number
                           },
"bus_departed":
{ Args: { "p_bus_id": string,"p_departed_at"?: string }; Returns: Json
                           },
"bus_manifest":
{ Args: { "p_bus_id": string }; Returns: {
              "boarded_at": string,"full_name": string,"reg_number": string,"seat_number": number,"whatsapp": string
            }[]
                           },
"bus_seat_map":
{ Args: { "p_bus_id": string }; Returns: {
              "seat_number": number,"state": string
            }[]
                           },
"can_manage_event":
{ Args: { "p_event_id": string }; Returns: boolean
                           },
"can_scan_event":
{ Args: { "p_event_id": string }; Returns: boolean
                           },
"cancel_registration":
{ Args: { "p_registration_id": string }; Returns: {
              "accommodation_option_id": string | null,
"accommodation_paid": number,
"badge_role": Database["public"]['Enums']["badge_role"],
"bus_paid": number,
"confirmed_at": string | null,
"created_at": string,
"date_of_birth": string,
"event_id": string,
"full_name": string,
"gender": Database["public"]['Enums']["gender"],
"guardian_name": string | null,
"guardian_phone": string | null,
"home_church": string | null,
"id": string,
"is_walk_in": boolean,
"meal_package_id": string | null,
"meals_paid": number,
"reg_number": number,
"status": Database["public"]['Enums']["registration_status"],
"ticket_token": string | null,
"updated_at": string,
"user_id": string | null,
"wants_bus": boolean,
"whatsapp": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"catering_summary":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"claim_messages":
{ Args: { "p_limit"?: number }; Returns: {
              "attempts": number,"body": string,"channel": Database["public"]['Enums']["message_channel"],"email": string,"event_id": string,"event_slug": string,"id": string,"registration_id": string,"subject": string,"template_key": Database["public"]['Enums']["message_key"],"ticket_token": string,"variables": Json
            }[]
                           },
"create_staff_invite":
{ Args: { "p_email": string,"p_event_ids"?: (string)[],"p_role": Database["public"]['Enums']["staff_role"],"p_stations"?: (string)[] }; Returns: {
              "email": string,"expires_at": string,"has_account": boolean,"invite_id": string,"token": string
            }[]
                           },
"effective_message_templates":
{ Args: { "p_event_id": string }; Returns: {
              "auto_send": boolean,"body": string,"channel": Database["public"]['Enums']["message_channel"],"is_custom": boolean,"key": Database["public"]['Enums']["message_key"],"subject": string,"template_id": string
            }[]
                           },
"enqueue_bus_details":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"enqueue_payment_reminders":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"event_day_overview":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"event_overview":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"event_spots_remaining":
{ Args: { "p_event_id": string }; Returns: number
                           },
"expire_overdue":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"export_registrations":
{ Args: { "p_event_id": string }; Returns: {
              "accommodation": string,"amount_paid": number,"answers": Json,"bed": string,"bus": boolean,"date_of_birth": string,"email": string,"full_name": string,"gender": Database["public"]['Enums']["gender"],"home_church": string,"meal_package": string,"reg_number": string,"registered_at": string,"status": Database["public"]['Enums']["registration_status"],"walk_in": boolean,"whatsapp": string
            }[]
                           },
"finish_message":
{ Args: { "p_error"?: string,"p_id": string,"p_ok": boolean }; Returns: Database["public"]['Enums']["message_status"]
                           },
"has_mfa":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"help_desk_find":
{ Args: { "p_event_id": string,"p_query": string }; Returns: {
              "amount_open": number,"bed": string,"bus": string,"checked_in_at": string,"full_name": string,"meal_package": string,"reg_number": string,"registration_id": string,"status": Database["public"]['Enums']["registration_status"],"whatsapp": string
            }[]
                           },
"help_desk_log_case":
{ Args: { "p_event_id": string,"p_kind": Database["public"]['Enums']["help_desk_kind"],"p_notes"?: string,"p_registration_id"?: string,"p_resolved"?: boolean }; Returns: {
              "details": NonNullable<Json>,
"event_id": string,
"id": string,
"kind": Database["public"]['Enums']["help_desk_kind"],
"notes": string | null,
"opened_at": string,
"opened_by": string | null,
"registration_id": string | null,
"resolved_at": string | null,
"resolved_by": string | null,
"status": Database["public"]['Enums']["help_desk_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "help_desk_cases"
        isOneToOne: true
        isSetofReturn: false
      } },
"help_desk_resolve_case":
{ Args: { "p_case_id": string,"p_notes"?: string }; Returns: {
              "details": NonNullable<Json>,
"event_id": string,
"id": string,
"kind": Database["public"]['Enums']["help_desk_kind"],
"notes": string | null,
"opened_at": string,
"opened_by": string | null,
"registration_id": string | null,
"resolved_at": string | null,
"resolved_by": string | null,
"status": Database["public"]['Enums']["help_desk_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "help_desk_cases"
        isOneToOne: true
        isSetofReturn: false
      } },
"help_desk_take_payment":
{ Args: { "p_notes"?: string,"p_registration_id": string,"p_storage_path": string }; Returns: {
              "accommodation_option_id": string | null,
"accommodation_paid": number,
"badge_role": Database["public"]['Enums']["badge_role"],
"bus_paid": number,
"confirmed_at": string | null,
"created_at": string,
"date_of_birth": string,
"event_id": string,
"full_name": string,
"gender": Database["public"]['Enums']["gender"],
"guardian_name": string | null,
"guardian_phone": string | null,
"home_church": string | null,
"id": string,
"is_walk_in": boolean,
"meal_package_id": string | null,
"meals_paid": number,
"reg_number": number,
"status": Database["public"]['Enums']["registration_status"],
"ticket_token": string | null,
"updated_at": string,
"user_id": string | null,
"wants_bus": boolean,
"whatsapp": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"help_desk_walk_in":
{ Args: { "p_accommodation_option_id"?: string,"p_answers"?: Json,"p_details": Json,"p_event_id": string,"p_meal_package_id"?: string,"p_notes"?: string,"p_storage_path"?: string,"p_wants_bus"?: boolean }; Returns: {
              "accommodation_option_id": string | null,
"accommodation_paid": number,
"badge_role": Database["public"]['Enums']["badge_role"],
"bus_paid": number,
"confirmed_at": string | null,
"created_at": string,
"date_of_birth": string,
"event_id": string,
"full_name": string,
"gender": Database["public"]['Enums']["gender"],
"guardian_name": string | null,
"guardian_phone": string | null,
"home_church": string | null,
"id": string,
"is_walk_in": boolean,
"meal_package_id": string | null,
"meals_paid": number,
"reg_number": number,
"status": Database["public"]['Enums']["registration_status"],
"ticket_token": string | null,
"updated_at": string,
"user_id": string | null,
"wants_bus": boolean,
"whatsapp": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"hold_seat":
{ Args: { "p_accommodation_option_id"?: string,"p_answers"?: Json,"p_details": Json,"p_event_id": string,"p_meal_package_id"?: string,"p_wants_bus"?: boolean }; Returns: {
              "accommodation_option_id": string | null,
"accommodation_paid": number,
"badge_role": Database["public"]['Enums']["badge_role"],
"bus_paid": number,
"confirmed_at": string | null,
"created_at": string,
"date_of_birth": string,
"event_id": string,
"full_name": string,
"gender": Database["public"]['Enums']["gender"],
"guardian_name": string | null,
"guardian_phone": string | null,
"home_church": string | null,
"id": string,
"is_walk_in": boolean,
"meal_package_id": string | null,
"meals_paid": number,
"reg_number": number,
"status": Database["public"]['Enums']["registration_status"],
"ticket_token": string | null,
"updated_at": string,
"user_id": string | null,
"wants_bus": boolean,
"whatsapp": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"invite_conductor":
{ Args: { "p_bus_id": string,"p_email": string }; Returns: {
              "email": string,"expires_at": string,"has_account": boolean,"invite_id": string,"token": string
            }[]
                           },
"is_super_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"log_authenticator_reset":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"meal_headcounts":
{ Args: { "p_event_id": string }; Returns: {
              "day": string,"dietary": Json,"headcount": number,"meal": Database["public"]['Enums']["meal_type"],"meal_slot_id": string
            }[]
                           },
"meal_package_marker":
{ Args: { "p_package_id": string }; Returns: string
                           },
"message_attendee":
{ Args: { "p_body": string,"p_registration_id": string,"p_subject": string }; Returns: number
                           },
"move_seat":
{ Args: { "p_bus_id": string,"p_registration_id": string,"p_seat_number": number }; Returns: {
              "assigned_at": string,
"assigned_by": string | null,
"boarded_at": string | null,
"boarded_scanner": string | null,
"bus_id": string,
"missed_at": string | null,
"registration_id": string,
"seat_number": number
            }
                          SetofOptions: {
        from: "*"
        to: "seat_assignments"
        isOneToOne: true
        isSetofReturn: false
      } },
"my_scan_stations":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_staff_invite":
{ Args: Record<PropertyKey, never>; Returns: {
              "email": string,"event_titles": (string)[],"expires_at": string,"invite_id": string,"inviter_name": string,"staff_role": Database["public"]['Enums']["staff_role"],"status": string
            }[]
                           },
"my_staff_role":
{ Args: Record<PropertyKey, never>; Returns: Database["public"]['Enums']["staff_role"]
                           },
"normalise_phone":
{ Args: { "p_phone": string }; Returns: string
                           },
"open_scheduled_events":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"pick_seat":
{ Args: { "p_bus_id": string,"p_registration_id": string,"p_seat_number": number }; Returns: {
              "assigned_at": string,
"assigned_by": string | null,
"boarded_at": string | null,
"boarded_scanner": string | null,
"bus_id": string,
"missed_at": string | null,
"registration_id": string,
"seat_number": number
            }
                          SetofOptions: {
        from: "*"
        to: "seat_assignments"
        isOneToOne: true
        isSetofReturn: false
      } },
"purge_audit_log":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"reg_code":
{ Args: { "p_reg_number": number }; Returns: string
                           },
"registration_account":
{ Args: { "p_registration_id": string }; Returns: {
              "account_created_at": string,"email": string,"events_count": number
            }[]
                           },
"registration_history":
{ Args: { "p_registration_id": string }; Returns: {
              "action": string,"actor_name": string,"at": string,"details": Json,"kind": string
            }[]
                           },
"reorder_event_questions":
{ Args: { "p_event_id": string,"p_ids": (string)[] }; Returns: undefined
                           },
"request_add_on_change":
{ Args: { "p_accommodation_option_id"?: string,"p_kind": Database["public"]['Enums']["payment_kind"],"p_meal_package_id"?: string,"p_registration_id": string,"p_wants_bus"?: boolean }; Returns: Json
                           },
"resend_ticket":
{ Args: { "p_registration_id": string }; Returns: number
                           },
"review_pop":
{ Args: { "p_accept": boolean,"p_proof_id": string,"p_reason"?: string }; Returns: {
              "amount_due": number,
"created_at": string,
"due_at": string | null,
"id": string,
"kind": Database["public"]['Enums']["payment_kind"],
"line_items": NonNullable<Json>,
"method": Database["public"]['Enums']["payment_method"] | null,
"reference": string,
"registration_id": string,
"remaining_seconds_at_submit": number | null,
"reminder_queued_at": string | null,
"status": Database["public"]['Enums']["payment_status"],
"target_accommodation_option_id": string | null,
"target_meal_package_id": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "payments"
        isOneToOne: true
        isSetofReturn: false
      } },
"revoke_staff_invite":
{ Args: { "p_invite_id": string }; Returns: undefined
                           },
"room_list":
{ Args: { "p_event_id": string }; Returns: {
              "accommodation": string,"bed_number": number,"block": string,"full_name": string,"gender": Database["public"]['Enums']["gender"],"reg_number": string,"whatsapp": string
            }[]
                           },
"scan":
{ Args: { "p_bus_id"?: string,"p_event_id": string,"p_kind": Database["public"]['Enums']["scan_kind"],"p_meal_slot_id"?: string,"p_scan_id"?: string,"p_scanner_id": string,"p_token": string }; Returns: Json
                           },
"scanner_heartbeat":
{ Args: { "p_event_id": string,"p_pending_scans"?: number,"p_scanner_id": string,"p_station": Database["public"]['Enums']["scan_kind"] }; Returns: undefined
                           },
"scanner_snapshot":
{ Args: { "p_bus_id"?: string,"p_event_id": string,"p_scanner_id"?: string,"p_station"?: Database["public"]['Enums']["scan_kind"] }; Returns: Json
                           },
"send_broadcast":
{ Args: { "p_body": string,"p_event_id": string,"p_statuses": (Database["public"]['Enums']["registration_status"])[],"p_subject": string }; Returns: number
                           },
"send_payment_reminders_now":
{ Args: { "p_event_id": string }; Returns: number
                           },
"set_badge_role":
{ Args: { "p_registration_id": string,"p_role": Database["public"]['Enums']["badge_role"] }; Returns: {
              "accommodation_option_id": string | null,
"accommodation_paid": number,
"badge_role": Database["public"]['Enums']["badge_role"],
"bus_paid": number,
"confirmed_at": string | null,
"created_at": string,
"date_of_birth": string,
"event_id": string,
"full_name": string,
"gender": Database["public"]['Enums']["gender"],
"guardian_name": string | null,
"guardian_phone": string | null,
"home_church": string | null,
"id": string,
"is_walk_in": boolean,
"meal_package_id": string | null,
"meals_paid": number,
"reg_number": number,
"status": Database["public"]['Enums']["registration_status"],
"ticket_token": string | null,
"updated_at": string,
"user_id": string | null,
"wants_bus": boolean,
"whatsapp": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_event_phase":
{ Args: { "p_event_id": string,"p_notify"?: boolean,"p_phase": Database["public"]['Enums']["event_phase"] }; Returns: {
              "add_ons_close_at": string | null,
"allow_walk_ins": boolean,
"bank_account": string | null,
"bank_name": string | null,
"bus_price": number,
"capacity": number,
"cover_path": string | null,
"created_at": string,
"created_by": string | null,
"description": string | null,
"ends_at": string | null,
"id": string,
"logo_path": string | null,
"next_reg_number": number,
"phase": Database["public"]['Enums']["event_phase"],
"price": number,
"registration_closes_at": string | null,
"registration_opens_at": string | null,
"reminder_hours": number,
"requires_approval": boolean,
"seat_changes_staff_only": boolean,
"seat_holds_on": boolean,
"seat_self_pick": boolean,
"slug": string,
"starts_at": string,
"time_to_pay_hours": number,
"title": string,
"transport_enabled": boolean,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_event_staff":
{ Args: { "p_event_ids": (string)[],"p_profile_id": string,"p_stations"?: (string)[] }; Returns: undefined
                           },
"set_staff_role":
{ Args: { "p_role": Database["public"]['Enums']["staff_role"],"p_user_id": string }; Returns: {
              "created_at": string,
"date_of_birth": string | null,
"email": string | null,
"full_name": string | null,
"gender": Database["public"]['Enums']["gender"] | null,
"home_church": string | null,
"id": string,
"staff_role": Database["public"]['Enums']["staff_role"] | null,
"updated_at": string,
"whatsapp": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "profiles"
        isOneToOne: true
        isSetofReturn: false
      } },
"slug_available":
{ Args: { "p_event_id"?: string,"p_slug": string }; Returns: boolean
                           },
"staff_directory":
{ Args: Record<PropertyKey, never>; Returns: {
              "assignments": Json,"email": string,"expires_at": string,"full_name": string,"invite_id": string,"invited_at": string,"kind": string,"last_sign_in_at": string,"mfa_enrolled": boolean,"profile_id": string,"staff_role": Database["public"]['Enums']["staff_role"]
            }[]
                           },
"still_to_arrive":
{ Args: { "p_event_id": string }; Returns: {
              "boarded_at": string,"bus_id": string,"bus_name": string,"departed_at": string,"departs_at": string,"full_name": string,"missed_at": string,"reg_number": string,"registration_id": string,"seat_number": number,"status": Database["public"]['Enums']["registration_status"],"wants_bus": boolean,"whatsapp": string
            }[]
                           },
"submit_pop":
{ Args: { "p_payment_id": string,"p_storage_path": string }; Returns: {
              "amount": number,
"id": string,
"payment_id": string,
"rejection_reason": string | null,
"reviewed_at": string | null,
"reviewed_by": string | null,
"status": Database["public"]['Enums']["proof_status"],
"storage_path": string,
"uploaded_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "proofs"
        isOneToOne: true
        isSetofReturn: false
      } },
"sync_scans":
{ Args: { "p_event_id": string,"p_rows": Json }; Returns: Json
                           },
"transport_summary":
{ Args: { "p_event_id": string }; Returns: Json
                           },
"unassign_bed":
{ Args: { "p_registration_id": string }; Returns: undefined
                           },
"unassign_seat":
{ Args: { "p_registration_id": string }; Returns: undefined
                           },
"update_event_settings":
{ Args: { "p_changes": Json,"p_event_id": string }; Returns: {
              "add_ons_close_at": string | null,
"allow_walk_ins": boolean,
"bank_account": string | null,
"bank_name": string | null,
"bus_price": number,
"capacity": number,
"cover_path": string | null,
"created_at": string,
"created_by": string | null,
"description": string | null,
"ends_at": string | null,
"id": string,
"logo_path": string | null,
"next_reg_number": number,
"phase": Database["public"]['Enums']["event_phase"],
"price": number,
"registration_closes_at": string | null,
"registration_opens_at": string | null,
"reminder_hours": number,
"requires_approval": boolean,
"seat_changes_staff_only": boolean,
"seat_holds_on": boolean,
"seat_self_pick": boolean,
"slug": string,
"starts_at": string,
"time_to_pay_hours": number,
"title": string,
"transport_enabled": boolean,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } }
          }
          Enums: {
            "badge_role": "attendee"|"leader"|"volunteer"|"speaker","event_phase": "draft"|"registration_open"|"registration_closed"|"add_ons_closed"|"event_day"|"wrapped_up","gender": "female"|"male","gender_rule": "none"|"women"|"men"|"same_gender","help_desk_kind": "late_payment"|"walk_in"|"badge_reprint"|"scan_problem"|"other","help_desk_status": "open"|"resolved","meal_type": "breakfast"|"lunch"|"supper","message_channel": "email"|"whatsapp","message_key": "seat_held"|"payment_reminder"|"pop_rejected"|"ticket_issued"|"bus_details"|"declined"|"pop_received"|"expired"|"cancelled"|"phase_notice"|"broadcast"|"direct"|"missed_bus","message_status": "queued"|"sent"|"failed"|"cancelled","payment_kind": "registration"|"meals"|"bus"|"accommodation","payment_method": "bank_transfer"|"help_desk","payment_status": "awaiting_payment"|"pop_submitted"|"accepted"|"expired"|"cancelled","proof_status": "submitted"|"accepted"|"rejected","question_type": "short_text"|"long_text"|"single_choice"|"multiple_choice"|"yes_no"|"date"|"number"|"file","registration_status": "registered"|"awaiting_payment"|"pop_submitted"|"pending_approval"|"confirmed"|"expired"|"cancelled","scan_kind": "gate"|"meal"|"board","staff_role": "super_admin"|"organiser"|"checkin"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "badge_role": ["attendee", "leader", "volunteer", "speaker"],"event_phase": ["draft", "registration_open", "registration_closed", "add_ons_closed", "event_day", "wrapped_up"],"gender": ["female", "male"],"gender_rule": ["none", "women", "men", "same_gender"],"help_desk_kind": ["late_payment", "walk_in", "badge_reprint", "scan_problem", "other"],"help_desk_status": ["open", "resolved"],"meal_type": ["breakfast", "lunch", "supper"],"message_channel": ["email", "whatsapp"],"message_key": ["seat_held", "payment_reminder", "pop_rejected", "ticket_issued", "bus_details", "declined", "pop_received", "expired", "cancelled", "phase_notice", "broadcast", "direct", "missed_bus"],"message_status": ["queued", "sent", "failed", "cancelled"],"payment_kind": ["registration", "meals", "bus", "accommodation"],"payment_method": ["bank_transfer", "help_desk"],"payment_status": ["awaiting_payment", "pop_submitted", "accepted", "expired", "cancelled"],"proof_status": ["submitted", "accepted", "rejected"],"question_type": ["short_text", "long_text", "single_choice", "multiple_choice", "yes_no", "date", "number", "file"],"registration_status": ["registered", "awaiting_payment", "pop_submitted", "pending_approval", "confirmed", "expired", "cancelled"],"scan_kind": ["gate", "meal", "board"],"staff_role": ["super_admin", "organiser", "checkin"]
          }
        }
} as const
