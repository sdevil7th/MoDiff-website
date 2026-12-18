export const edition = process.env.MODIFF_EDITION ?? 'owner'
if (!['owner', 'invite'].includes(edition)) throw Error('Expected MODIFF_EDITION=owner or invite')
export const invite = edition === 'invite'
