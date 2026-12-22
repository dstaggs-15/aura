export type Profile = {
  id: string
  username: string
  username_color: string
  bio: string | null
  avatar_url: string | null
  banner_url: string | null
  aura: number
  aura_all_time: number
  streak: number
  last_checkin: string | null
  last_post_activity_at: string
  post_inactivity_stage: number
  created_at: string
  is_member: boolean
  notify_new_posts: boolean
  accent_color: string
  profile_theme: 'clean' | 'neon' | 'retro' | 'clown' | 'fire' | 'darkblue'
  pinned_post_id: number | null
  custom_title: string | null
  showcased_badges: string[]
  profile_layout: 'classic' | 'compact' | 'cards' | 'banner'
}

export type Post = {
  id: number
  user_id: string
  text: string
  image_url: string | null
  image_urls: string[]
  aura: number
  created_at: string
  callout_target_id: string | null
  callout_sentiment: 'good' | 'bad' | null
  callout_penalty: number
  edit_count: number
  has_votes: boolean
  visibility: 'public' | 'friends'
  profiles?: Profile
}

export type Vote = {
  id: number
  voter_id: string
  post_id: number
  value: number
}

export type ProfileVote = {
  id: number
  voter_id: string
  target_id: string
  value: number
}

export type Comment = {
  id: number
  post_id: number
  user_id: string
  text: string
  created_at: string
  parent_comment_id: number | null
  profiles?: Profile
}

export type LedgerEntry = {
  id: number
  user_id: string
  amount: number
  type: string
  description: string | null
  balance_after: number
  created_at: string
}

export type PostTag = {
  id: number
  post_id: number
  tagged_user_id: string
  created_at: string
}

export type Friendship = {
  id: number
  requester_id: string
  addressee_id: string
  status: 'pending' | 'accepted'
  created_at: string
  updated_at: string
}

export type Notification = {
  id: number
  user_id: string
  actor_id: string | null
  type: string
  post_id: number | null
  message: string
  read_at: string | null
  created_at: string
}

export type Announcement = {
  id: number
  author_id: string
  message: string
  created_at: string
}
