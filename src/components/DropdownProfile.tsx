import type { ReactNode } from 'react'
import { ClockIcon, GaugeIcon, SettingsIcon, UserIcon } from 'lucide-react'

import { Avatar, AvatarImage, AvatarFallback } from './ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'

type Props = {
  trigger: ReactNode
  onOpenHistory: () => void
  onOpenAccount: () => void
  onOpenSettings: () => void
  onOpenContext: () => void
  name?: string
  email?: string
  avatarUrl?: string
  defaultOpen?: boolean
  align?: 'start' | 'center' | 'end'
}

/** Profile menu: the trigger only opens this dropdown, never a page directly. */
const ProfileDropdown = ({
  trigger,
  onOpenHistory,
  onOpenAccount,
  onOpenSettings,
  onOpenContext,
  name,
  email,
  avatarUrl,
  defaultOpen,
  align = 'end',
}: Props) => {
  const initials = (name || email || 'A').charAt(0).toUpperCase()
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent className='w-56 rounded-xl border-line bg-elevated p-1.5 shadow-xl' align={align || 'end'} sideOffset={8}>
        <DropdownMenuLabel className='flex items-center gap-2.5 px-2.5 py-2 font-normal'>
          <Avatar className='size-8'>
            {avatarUrl ? <AvatarImage src={avatarUrl} alt={name ?? 'Account'} /> : null}
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          <div className='flex min-w-0 flex-1 flex-col items-start'>
            <span className='truncate text-[12.5px] font-medium text-foreground'>
              {name || 'Account'}
            </span>
            <span className='truncate text-[10.5px] text-muted-foreground'>
              {email || 'Not signed in'}
            </span>
          </div>
        </DropdownMenuLabel>

        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuItem className='rounded-lg px-2.5 py-2 text-[12px]' onSelect={onOpenHistory}>
            <ClockIcon className='size-4 text-foreground' />
            <span>Chat history</span>
          </DropdownMenuItem>
          <DropdownMenuItem className='rounded-lg px-2.5 py-2 text-[12px]' onSelect={onOpenAccount}>
            <UserIcon className='size-4 text-foreground' />
            <span>My account</span>
          </DropdownMenuItem>
          <DropdownMenuItem className='rounded-lg px-2.5 py-2 text-[12px]' onSelect={onOpenSettings}>
            <SettingsIcon className='size-4 text-foreground' />
            <span>Settings</span>
          </DropdownMenuItem>
          <DropdownMenuItem className='rounded-lg px-2.5 py-2 text-[12px]' onSelect={onOpenContext}>
            <GaugeIcon className='size-4 text-foreground' />
            <span>Context window</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default ProfileDropdown
