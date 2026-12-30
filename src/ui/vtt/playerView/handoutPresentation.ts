export const handoutDeletionNotice = 'Материал будет удалён из раздатки. Уже отправленные сообщения останутся в чате. Отменить удаление нельзя.';
export const handoutRevokeNotice = 'Игроки больше не увидят материал ни в раздатке, ни в чате. У мастера сообщения останутся.';

export function handoutPresentation(visible: boolean) {
  return visible ? {
    status: 'У игроков',
    action: 'Отправить в чат ещё раз',
    hint: 'Материал доступен в раздатке игроков.'
  } : {
    status: 'Черновик',
    action: 'Поделиться с игроками',
    hint: 'Материал появится в чате и сохранится в раздатке игроков.'
  };
}
