import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#080a0d',
          border: '6px solid #f59e0b',
          borderRadius: '32px',
          position: 'relative',
          fontFamily: 'sans-serif',
        }}
      >
        <div
          style={{
            fontSize: '96px',
            fontWeight: 800,
            color: '#f59e0b',
            lineHeight: 1,
          }}
        >
          M
        </div>
        <div
          style={{
            display: 'flex',
            gap: '8px',
            marginTop: '10px',
          }}
        >
          <div style={{ width: '10px', height: '10px', borderRadius: '999px', backgroundColor: '#f59e0b' }} />
          <div style={{ width: '10px', height: '10px', borderRadius: '999px', backgroundColor: '#f97316' }} />
          <div style={{ width: '10px', height: '10px', borderRadius: '999px', backgroundColor: '#10b981' }} />
        </div>
      </div>
    ),
    { ...size }
  );
}
