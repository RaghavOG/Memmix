import { NextResponse } from 'next/server';
import { getLlmsTxtContent } from '@/lib/llms-doc';

export async function GET() {
  const text = await getLlmsTxtContent();
  return new NextResponse(text, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
