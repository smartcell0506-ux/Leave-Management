import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
};

function resolveMimeType(
  blobType: string | undefined,
  fileName: string | null,
  storagePath: string
): string {
  const candidates = [fileName, storagePath].filter(Boolean) as string[];
  for (const name of candidates) {
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    if (ext && MIME_BY_EXT[ext]) {
      return MIME_BY_EXT[ext];
    }
  }
  if (blobType && blobType !== 'application/octet-stream') {
    return blobType;
  }
  return 'application/octet-stream';
}

function buildContentDisposition(
  isDownload: boolean,
  rawName: string | null,
  storagePath: string
): string {
  const baseName =
    rawName?.trim() ||
    storagePath.split('/').pop()?.trim() ||
    'supporting-document';
  const asciiFallback = baseName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(baseName);
  const mode = isDownload ? 'attachment' : 'inline';
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ leaveId: string }> }
) {
  try {
    const { leaveId } = await context.params;
    if (!leaveId || !UUID_REGEX.test(leaveId)) {
      return NextResponse.json({ error: 'Invalid leave ID.' }, { status: 400 });
    }

    const serverSupabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await serverSupabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: callerProfile } = await serverSupabase
      .from('profiles')
      .select('is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (!callerProfile?.is_active) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Query through user's RLS-enforced client first so only authorized viewers
    // (applicant, covering Munshi, routing/holding Authority, SSP, or Super Admin)
    // can retrieve the attachment metadata.
    const { data: leaveRow, error: leaveError } = await serverSupabase
      .from('leave_applications')
      .select('id, attachment_path, attachment_name')
      .eq('id', leaveId)
      .maybeSingle();

    if (leaveError) {
      return NextResponse.json(
        { error: 'Unable to verify attachment access.' },
        { status: 500 }
      );
    }

    if (!leaveRow || !leaveRow.attachment_path) {
      return NextResponse.json(
        { error: 'Attachment not found.' },
        { status: 404 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'Storage service not configured.' },
        { status: 503 }
      );
    }

    const supabaseAdmin = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: fileBlob, error: downloadError } = await supabaseAdmin.storage
      .from('leave-attachments')
      .download(leaveRow.attachment_path);

    if (downloadError || !fileBlob) {
      return NextResponse.json(
        { error: 'Failed to retrieve attachment file.' },
        { status: 404 }
      );
    }

    const reqUrl = new URL(request.url);
    const isDownload = reqUrl.searchParams.get('download') === '1';
    const contentType = resolveMimeType(
      fileBlob.type,
      leaveRow.attachment_name,
      leaveRow.attachment_path
    );
    const contentDisposition = buildContentDisposition(
      isDownload,
      leaveRow.attachment_name,
      leaveRow.attachment_path
    );

    const bytes = await fileBlob.arrayBuffer();

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': contentDisposition,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Unexpected attachment error.',
      },
      { status: 500 }
    );
  }
}
