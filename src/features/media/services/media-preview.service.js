import "server-only";

const STAGING_BUCKET = "trendpilot-media-staging";
const PUBLIC_BUCKET = "trendpilot-media";

export async function getMediaPreviewUrl(supabase, asset) {
  if (!asset || asset.status === "archived") {
    return null;
  }

  if (asset.bucket_id === PUBLIC_BUCKET && asset.status === "published") {
    const { data } = supabase.storage
      .from(PUBLIC_BUCKET)
      .getPublicUrl(asset.object_path);

    return data?.publicUrl ?? null;
  }

  if (asset.bucket_id === STAGING_BUCKET && asset.status === "staged") {
    const { data, error } = await supabase.storage
      .from(STAGING_BUCKET)
      .createSignedUrl(asset.object_path, 3600);

    if (error) return null;

    return data?.signedUrl ?? null;
  }

  return null;
}
