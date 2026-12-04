export type AgentInput = {
  action?: string
  blog?: Record<string, unknown>
  outline?: unknown
  outline_approved?: boolean
  outlineApproved?: boolean
  field?: string
  repair?: unknown
}

export type AgentAction =
  | 'generate_outline'
  | 'write_full_blog'
  | 'fill_seo_fields'
  | 'regenerate_field'
  | 'check_my_blog'
