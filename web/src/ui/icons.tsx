import type { ReactNode } from 'react';

const icon = (paths: ReactNode) =>
  function Icon({ className = 'size-5' }: { className?: string }) {
    return (
      <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" aria-hidden="true">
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
