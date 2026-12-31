import { TeamConversation } from './entities/team-conversation.entity';

export function conversationMemberIds(conversation: TeamConversation): string[] {
  if (!conversation.is_group) {
    return [conversation.user1_id, conversation.user2_id].filter(Boolean);
  }
  let members: string[] = [];
  try {
    members = conversation.member_ids ? JSON.parse(conversation.member_ids) : [];
  } catch {
    members = [];
  }
  return [...new Set([...members, conversation.created_by_id].filter(Boolean))];
}
