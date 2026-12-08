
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
            "bus_seats": {
                  Row: {
                    "bus_label": string,"created_at": string,"event_id": string,"id": string,"registration_id": string | null,"seat_no": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bus_label": string,"created_at"?: string,"event_id": string,"id"?: string,"registration_id"?: string | null,"seat_no": number,"updated_at"?: string
                  }
                  Update: {
                    "bus_label"?: string,"created_at"?: string,"event_id"?: string,"id"?: string,"registration_id"?: string | null,"seat_no"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bus_seats_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bus_seats_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bus_seats_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                },"check_ins": {
                  Row: {
                    "device_id": string | null,"id": string,"imported_at": string,"scanned_at": string,"ticket_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "device_id"?: string | null,"id"?: string,"imported_at"?: string,"scanned_at": string,"ticket_id": string
                  }
                  Update: {
                    "device_id"?: string | null,"id"?: string,"imported_at"?: string,"scanned_at"?: string,"ticket_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "check_ins_ticket_id_fkey"
      columns: ["ticket_id"]
isOneToOne: true
      referencedRelation: "tickets"
      referencedColumns: ["id"]
    }
                  ]
                },"event_organisers": {
                  Row: {
                    "created_at": string,"event_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"profile_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_organisers_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_organisers_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "public_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_organisers_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"events": {
                  Row: {
                    "capacity": number,"created_at": string,"created_by": string | null,"description": string | null,"ends_at": string | null,"has_bus_seating": boolean,"id": string,"payment_window_hours": number,"price": number,"requires_approval": boolean,"slug": string,"starts_at": string,"status": Database["public"]['Enums']["event_status"],"title": string,"updated_at": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "capacity": number,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"ends_at"?: string | null,"has_bus_seating"?: boolean,"id"?: string,"payment_window_hours"?: number,"price"?: number,"requires_approval"?: boolean,"slug": string,"starts_at": string,"status"?: Database["public"]['Enums']["event_status"],"title": string,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "capacity"?: number,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"ends_at"?: string | null,"has_bus_seating"?: boolean,"id"?: string,"payment_window_hours"?: number,"price"?: number,"requires_approval"?: boolean,"slug"?: string,"starts_at"?: string,"status"?: Database["public"]['Enums']["event_status"],"title"?: string,"updated_at"?: string,"venue"?: string | null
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
                },"payment_proofs": {
                  Row: {
                    "decision": Database["public"]['Enums']["pop_decision"] | null,"id": string,"registration_id": string,"rejection_reason": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"storage_path": string,"submitted_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decision"?: Database["public"]['Enums']["pop_decision"] | null,"id"?: string,"registration_id": string,"rejection_reason"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"storage_path": string,"submitted_at"?: string
                  }
                  Update: {
                    "decision"?: Database["public"]['Enums']["pop_decision"] | null,"id"?: string,"registration_id"?: string,"rejection_reason"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"storage_path"?: string,"submitted_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payment_proofs_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payment_proofs_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"date_of_birth": string | null,"full_name": string | null,"id": string,"phone": string | null,"role": Database["public"]['Enums']["user_role"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"date_of_birth"?: string | null,"full_name"?: string | null,"id": string,"phone"?: string | null,"role"?: Database["public"]['Enums']["user_role"],"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"date_of_birth"?: string | null,"full_name"?: string | null,"id"?: string,"phone"?: string | null,"role"?: Database["public"]['Enums']["user_role"],"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"registration_events": {
                  Row: {
                    "actor_id": string | null,"created_at": string,"from_status": Database["public"]['Enums']["registration_status"] | null,"id": string,"note": string | null,"registration_id": string,"to_status": Database["public"]['Enums']["registration_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"created_at"?: string,"from_status"?: Database["public"]['Enums']["registration_status"] | null,"id"?: string,"note"?: string | null,"registration_id": string,"to_status": Database["public"]['Enums']["registration_status"]
                  }
                  Update: {
                    "actor_id"?: string | null,"created_at"?: string,"from_status"?: Database["public"]['Enums']["registration_status"] | null,"id"?: string,"note"?: string | null,"registration_id"?: string,"to_status"?: Database["public"]['Enums']["registration_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "registration_events_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "registration_events_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: false
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                },"registrations": {
                  Row: {
                    "created_at": string,"event_id": string,"id": string,"payment_deadline": string | null,"phone": string,"remaining_seconds_at_submit": number | null,"status": Database["public"]['Enums']["registration_status"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"id"?: string,"payment_deadline"?: string | null,"phone": string,"remaining_seconds_at_submit"?: number | null,"status": Database["public"]['Enums']["registration_status"],"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"id"?: string,"payment_deadline"?: string | null,"phone"?: string,"remaining_seconds_at_submit"?: number | null,"status"?: Database["public"]['Enums']["registration_status"],"updated_at"?: string,"user_id"?: string
                  }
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
    },{
      foreignKeyName: "registrations_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"tickets": {
                  Row: {
                    "code": string,"id": string,"issued_at": string,"registration_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"id"?: string,"issued_at"?: string,"registration_id": string
                  }
                  Update: {
                    "code"?: string,"id"?: string,"issued_at"?: string,"registration_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tickets_registration_id_fkey"
      columns: ["registration_id"]
isOneToOne: true
      referencedRelation: "registrations"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "public_events": {
                  Row: {
                    "capacity": number,"description": string | null,"ends_at": string | null,"has_bus_seating": boolean,"id": string,"payment_window_hours": number,"price": number,"requires_approval": boolean,"slug": string,"starts_at": string,"status": Database["public"]['Enums']["event_status"],"title": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "capacity"?: number | null,"description"?: string | null,"ends_at"?: string | null,"has_bus_seating"?: boolean | null,"id"?: string | null,"payment_window_hours"?: number | null,"price"?: number | null,"requires_approval"?: boolean | null,"slug"?: string | null,"starts_at"?: string | null,"status"?: Database["public"]['Enums']["event_status"] | null,"title"?: string | null,"venue"?: string | null
                         }
                        Update: {
                           "capacity"?: number | null,"description"?: string | null,"ends_at"?: string | null,"has_bus_seating"?: boolean | null,"id"?: string | null,"payment_window_hours"?: number | null,"price"?: number | null,"requires_approval"?: boolean | null,"slug"?: string | null,"starts_at"?: string | null,"status"?: Database["public"]['Enums']["event_status"] | null,"title"?: string | null,"venue"?: string | null
                         }
                        Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "approve_registration":
{ Args: { "p_approve": boolean,"p_registration_id": string }; Returns: {
              "created_at": string,
"event_id": string,
"id": string,
"payment_deadline": string | null,
"phone": string,
"remaining_seconds_at_submit": number | null,
"status": Database["public"]['Enums']["registration_status"],
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"assign_bus_seat":
{ Args: { "p_bus_label": string,"p_registration_id": string,"p_seat_no": number }; Returns: {
              "bus_label": string,
"created_at": string,
"event_id": string,
"id": string,
"registration_id": string | null,
"seat_no": number,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "bus_seats"
        isOneToOne: true
        isSetofReturn: false
      } },
"available_bus_seats":
{ Args: { "p_event_id": string }; Returns: {
              "bus_label": string,"seat_no": number
            }[]
                           },
"can_manage_event":
{ Args: { "p_event_id": string }; Returns: boolean
                           },
"cancel_registration":
{ Args: { "p_registration_id": string }; Returns: {
              "created_at": string,
"event_id": string,
"id": string,
"payment_deadline": string | null,
"phone": string,
"remaining_seconds_at_submit": number | null,
"status": Database["public"]['Enums']["registration_status"],
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_bus_seats":
{ Args: { "p_bus_label": string,"p_event_id": string,"p_seat_count": number }; Returns: number
                           },
"event_spots_remaining":
{ Args: { "p_event_id": string }; Returns: number
                           },
"expire_overdue":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"export_roster":
{ Args: { "p_event_id": string }; Returns: {
              "attendee_name": string,"bus_label": string,"phone": string,"registration_id": string,"seat_no": number,"ticket_code": string
            }[]
                           },
"import_check_ins":
{ Args: { "p_event_id": string,"p_rows": Json }; Returns: Json
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_event_organiser":
{ Args: { "p_event_id": string }; Returns: boolean
                           },
"normalise_phone":
{ Args: { "p_phone": string }; Returns: string
                           },
"owns_registration":
{ Args: { "p_registration_id": string }; Returns: boolean
                           },
"register":
{ Args: { "p_event_id": string }; Returns: {
              "created_at": string,
"event_id": string,
"id": string,
"payment_deadline": string | null,
"phone": string,
"remaining_seconds_at_submit": number | null,
"status": Database["public"]['Enums']["registration_status"],
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"review_pop":
{ Args: { "p_approve": boolean,"p_proof_id": string,"p_reason"?: string }; Returns: {
              "created_at": string,
"event_id": string,
"id": string,
"payment_deadline": string | null,
"phone": string,
"remaining_seconds_at_submit": number | null,
"status": Database["public"]['Enums']["registration_status"],
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "registrations"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_user_role":
{ Args: { "p_role": Database["public"]['Enums']["user_role"],"p_user_id": string }; Returns: {
              "created_at": string,
"date_of_birth": string | null,
"full_name": string | null,
"id": string,
"phone": string | null,
"role": Database["public"]['Enums']["user_role"],
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "profiles"
        isOneToOne: true
        isSetofReturn: false
      } },
"submit_pop":
{ Args: { "p_registration_id": string,"p_storage_path": string }; Returns: {
              "decision": Database["public"]['Enums']["pop_decision"] | null,
"id": string,
"registration_id": string,
"rejection_reason": string | null,
"reviewed_at": string | null,
"reviewed_by": string | null,
"storage_path": string,
"submitted_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "payment_proofs"
        isOneToOne: true
        isSetofReturn: false
      } }
          }
          Enums: {
            "event_status": "draft"|"open"|"closed","pop_decision": "approved"|"rejected","registration_status": "registered"|"awaiting_payment"|"pop_submitted"|"pending_approval"|"confirmed"|"expired"|"cancelled","user_role": "admin"|"organiser"|"attendee"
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
            "event_status": ["draft", "open", "closed"],"pop_decision": ["approved", "rejected"],"registration_status": ["registered", "awaiting_payment", "pop_submitted", "pending_approval", "confirmed", "expired", "cancelled"],"user_role": ["admin", "organiser", "attendee"]
          }
        }
} as const
