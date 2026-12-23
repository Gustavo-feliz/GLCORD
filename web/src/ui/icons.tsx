import type { ReactNode } from 'react';

const icon = (paths: ReactNode) =>
  function Icon({ className = '' }: { className?: string }) {
    return (
      <svg viewBox="0 0 24 24" className={`shrink-0 ${className.includes('size-') ? '' : 'size-5'} ${className}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {paths}
      </svg>
    );
  };

const mic = <><path d="M9 5.500a3 3 0 0 1 6 0V11a3 3 0 0 1-6 0z" /><path d="M5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21" /></>;
const cam = <><path d="M3 7h12v10H3z" /><path d="m15 11 6-3.500v9L15 13" /></>;
const slash = <path d="M4 3.500 20 20.500" />;

export const Mic = icon(mic);
export const MicOff = icon(<>{mic}{slash}</>);
export const Cam = icon(cam);
export const CamOff = icon(<>{cam}{slash}</>);
export const Screen = icon(<><path d="M3 5h18v11H3zM9 20h6" /><path d="M12 13V8.500M9.500 10.500 12 8l2.500 2.500" /></>);
export const ScreenOff = icon(<><path d="M3 5h18v11H3zM9 20h6" /><path d="m9.500 8 5 5m0-5-5 5" /></>);
export const Chat = icon(<path d="M3.500 5h17v11.500H11L7 20v-3.500H3.500z" />);
export const Leave = icon(<><path d="M13 4H5v16h8" /><path d="M10 12h10m-4-4 4 4-4 4" /></>);
export const AddPerson = icon(<><circle cx="10" cy="8" r="3.500" /><path d="M3.500 20c0-4 2.700-6.500 6.500-6.500 1.200 0 2.300.250 3.200.700M18 14v6m-3-3h6" /></>);
export const Copy = icon(<><path d="M8.500 8.500H20V20H8.500z" /><path d="M15.500 5V4H4v11.500h1" /></>);
export const Check = icon(<path d="m5 12.500 4.500 4.500L19 7.500" />);
export const Close = icon(<path d="m6 6 12 12M18 6 6 18" />);
export const Back = icon(<path d="m14.500 5-7 7 7 7" />);
export const Phone = icon(<path d="M5 4h4l1.500 5-2.500 1.500c1 2.500 3 4.500 5.500 5.500l1.500-2.500 5 1.500v4c0 .5-.5 1-1 1C11 20 4 13 4 5c0-.5.5-1 1-1z" />);
export const Pencil = icon(<path d="M4 20v-4L16.500 3.500l4 4L8 20zM14 6l4 4" />);
export const Trash = icon(<path d="M4 6.500h16M9.500 6V3.500h5V6M6 6.500 7 20.500h10l1-14M10 10.500v6m4-6v6" />);
export const More = icon(<path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />);
export const Expand = icon(<path d="M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5" />);
export const Clip = icon(<path d="m19.500 11-7.800 7.800a4.600 4.600 0 0 1-6.500-6.500L13.500 4a3 3 0 0 1 4.300 4.300l-8 8a1.500 1.500 0 0 1-2.200-2.200L15 6.800" />);
export const Send = icon(<path d="m6 4 14 8-14 8 2.500-8zM8.500 12H13" />);
export const Reply = icon(<path d="M9.500 6 4 11.500 9.500 17M4.500 11.500H14c3.500 0 6 2.500 6 6v1" />);
export const Smile = icon(<><circle cx="12" cy="12" r="8.500" /><path d="M8.500 14c.7 1.300 2 2 3.500 2s2.800-.7 3.500-2M9 9.500v.01M15 9.500v.01" /></>);
export const Download = icon(<path d="M12 4v11m-4.500-4.500L12 15l4.500-4.500M4.500 20h15" />);
export const FileIcon = icon(<path d="M6 3h8l4.500 4.500V21H6zM13.500 3.500V8H18" />);
export const Sound = icon(<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11" />);
export const People = icon(<><circle cx="9" cy="8" r="3.500" /><path d="M2.500 20c0-4 2.700-6.500 6.500-6.500s6.500 2.500 6.500 6.500M15.500 4.800a3.500 3.500 0 0 1 0 6.400M18 14c2.200.8 3.500 2.900 3.500 6" /></>);
export const Hash = icon(<path d="M9.500 4 7.500 20M16.500 4l-2 16M4.500 9H20M4 15h15.500" />);
export const Bars = icon(<path d="M5 10v4M9.700 6v12M14.300 8.500v7M19 4v16" strokeWidth="2.200" />);
export const Plus = icon(<path d="M12 5v14M5 12h14" />);
export const Gear = icon(<><circle cx="12" cy="12" r="3.200" /><path d="M10.300 3.500h3.400l.6 2.400 1.800 1 2.400-.7 1.700 3-1.800 1.700v2.200l1.800 1.700-1.700 3-2.400-.7-1.800 1-.6 2.400h-3.400l-.6-2.400-1.800-1-2.400.7-1.700-3 1.800-1.700v-2.200L3.800 9.200l1.700-3 2.400.7 1.800-1z" /></>);
export const Ears = icon(<path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h3.500v6H4zM16.500 14H20v6h-3.500z" />);
export const EarsOff = icon(<path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h3.500v6H4zM16.500 14H20v6h-3.500zM4 3.500 20 20.500" />);
export const Pin = icon(<path d="M9 3.500h6l-.8 6.500 3.300 3.500v1.500h-11V13.500L9.800 10zM12 15v6" />);
export const Search = icon(<><circle cx="10.500" cy="10.500" r="6" /><path d="m15 15 5 5" /></>);
export const Home = icon(<path d="M4 11 12 4l8 7v9h-5.500v-5.500h-5V20H4z" />);
export const Bell = icon(<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 21h4" />);
export const BellOff = icon(<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 21h4M4 3.500 20 20.500" />);
export const Shield = icon(<path d="M12 3.500 19 6v6c0 4.500-3 7.200-7 8.500-4-1.300-7-4-7-8.500V6z" />);
export const Down = icon(<path d="m6 9.500 6 6 6-6" />);
export const Up = icon(<path d="m6 14.500 6-6 6 6" />);
export const Menu3 = icon(<path d="M4 7h16M4 12h16M4 17h16" />);
export const User = icon(<><circle cx="12" cy="8" r="3.800" /><path d="M4.500 20.500c0-4 3-6.500 7.500-6.500s7.500 2.500 7.500 6.500" /></>);
export const Brush = icon(<path d="M4 20c3.500 0 5-1.200 5-3.500a2.500 2.500 0 0 0-2.500-2.500C4 14 5 18 4 20zM9.500 15 20 4.500 18.500 3 8 13.500" />);
export const Keyboard = icon(<path d="M3 6.500h18v11H3zM7 10h.01M10.500 10h.01M14 10h.01M17.500 10h.01M8 14h8" />);
export const Eye = icon(<><path d="M3 12c2.500-4.200 5.500-6.300 9-6.300s6.500 2.100 9 6.300c-2.500 4.200-5.500 6.300-9 6.300S5.500 16.200 3 12z" /><circle cx="12" cy="12" r="2.500" /></>);
export const Crown = icon(<path d="M4 18.500 3 8l5 3.500L12 5l4 6.500L21 8l-1 10.500z" />);
export const Lock = icon(<><path d="M5.500 11h13v9h-13zM8 11V8a4 4 0 0 1 8 0v3" /></>);
export const Signal = icon(<path d="M5 19a14 14 0 0 1 14-14M5 19a8.500 8.500 0 0 1 8.500-8.500M5 19h.01" strokeWidth="2.200" />);
export const Hangup = icon(<path d="M2.500 13.200c5.300-5.600 13.700-5.600 19 0l-2.400 3.600-4.200-1.700v-2.700a12 12 0 0 0-5.800 0v2.700l-4.200 1.700z" fill="currentColor" />);
export const Music = icon(<><path d="M9 17.500V5.500l10-2v12" /><circle cx="6.500" cy="17.500" r="2.500" /><circle cx="16.500" cy="15.500" r="2.500" /></>);
export const Access = icon(<><circle cx="12" cy="4.800" r="1.500" /><path d="M5 9c4.500 1.300 9.500 1.300 14 0M12 10.200v4M12 14.200l-3 6.300M12 14.200l3 6.300" /></>);
export const TextIcon = icon(<path d="M5 6.500V5h14v1.500M12 5v14M9.500 19h5" />);
export const Live = icon(<><circle cx="12" cy="12" r="2.500" /><path d="M7.500 7.500a6.400 6.400 0 0 0 0 9M16.500 7.500a6.400 6.400 0 0 1 0 9M4.600 4.600a10.500 10.500 0 0 0 0 14.800M19.400 4.600a10.500 10.500 0 0 1 0 14.800" /></>);
export const Laptop = icon(<path d="M5 5.500h14v10H5zM2.500 19h19" />);
export const Code = icon(<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.500 5l-3 14" />);
export const Scroll = icon(<path d="M7 4h12v13a3 3 0 0 1-3 3H6a2.500 2.500 0 0 1-2.500-2.500V16H14v1.500A2.500 2.500 0 0 0 16.500 20M7 4a2.500 2.500 0 0 0-2.500 2.500V16M10 8.500h5.500M10 12h5.500" />);
export const Clock = icon(<><circle cx="12" cy="12" r="8.500" /><path d="M12 7v5l3.500 2" /></>);
export const Star = icon(<path d="m12 3.800 2.500 5.200 5.700.8-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.8z" />);
export const Wave = icon(<path d="M4 12h16m-6-6 6 6-6 6" />);
export const Play = icon(<path d="M7.500 4.500v15l12-7.500z" fill="currentColor" />);
export const Pause = icon(<path d="M8 5v14M16 5v14" strokeWidth="3.600" />);
export const Next = icon(<><path d="M5 5v14l10-7z" fill="currentColor" /><path d="M18.500 5v14" strokeWidth="2.400" /></>);
export const Repeat = icon(<path d="M16.500 3.500 20 7l-3.500 3.500M20 7H7.500A3.500 3.500 0 0 0 4 10.500V12M7.500 20.500 4 17l3.500-3.500M4 17h12.500a3.500 3.500 0 0 0 3.500-3.500V12" />);
export const Shuffle = icon(<path d="M17 4l3 3-3 3M20 7h-3c-5 0-5 10-10 10H4M4 7h3c2 0 3.200 1.600 4.300 3.500M17 14l3 3-3 3M20 17h-3c-2 0-3.200-1.600-4.300-3.500" />);
export const Stop = icon(<path d="M6.500 6.500h11v11h-11z" fill="currentColor" />);
