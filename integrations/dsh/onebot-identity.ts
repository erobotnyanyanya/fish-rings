type Inbound = {self_id?: unknown; user_id?: unknown; group_id?: unknown; message_type?: unknown;
  post_type?: unknown; sender?: {user_id?: unknown} | null};
const validId = (id:unknown): id is number => typeof id==='number' && Number.isSafeInteger(id) && id>0;

// A sender and a room are different identities, even when their numbers match.
export function onebotIdentity(event: Inbound, bot: number, ownerIds: ReadonlySet<number>) {
  if (!event || event.post_type !== 'message' || !validId(bot) || event.self_id !== bot ||
      !validId(event.user_id) || event.user_id === bot ||
      (event.sender?.user_id !== undefined && event.sender.user_id !== event.user_id)) return null;
  const group = event.message_type === 'group';
  if (group ? !validId(event.group_id) : event.message_type !== 'private' || event.group_id != null) return null;
  const room = group ? 'group:'+event.group_id : 'private:'+event.user_id;
  const account = 'qq:'+bot;
  return {room, audienceId:account+':'+room, speakerId:account+':user:'+event.user_id,
    participantId:account+':'+room+':user:'+event.user_id,
    relation: !group && ownerIds.has(event.user_id) ? 'owner-private' : group ? 'group-member' : 'private-contact'};
}
