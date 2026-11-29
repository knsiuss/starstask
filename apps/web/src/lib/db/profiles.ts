import "server-only";

import { cache } from "react";

import {
  classJoinResultSchema,
  myProfileSchema,
  parseCanonicalClassName,
  type CanonicalClassIdentity,
  type ClassJoinResult,
  type MyProfile,
  type ProfileBioInput,
  type ProfileOnboardingInput,
} from "@starstask/contracts";

export type CreateClassRpcInput = {
  slug: string;
  name: string;
  courseName: string;
  semester: string;
  academicYear: string;
  description: string;
  joinPolicy: "invitation" | "open";
};

import { getSessionUser } from "@/lib/auth/session";
import { DataAccessError } from "@/lib/db/assignments";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * The tenant a class created by this student belongs to.
 *
 * Resolved from the caller's own active university membership (the RLS policy
 * on `university_memberships` restricts the read to their rows). The RPC
 * already accepts and validates `p_university_id`; passing it is what keeps a
 * self-organized class inside its university instead of leaving
 * `classes.university_id` NULL, which made every academic-admin route answer
 * `class_unlinked` for that class.
 *
 * A caller with no membership, or with memberships in more than one
 * university, gets NULL rather than an arbitrary pick: the class is created
 * tenant-less, exactly as before, and can be linked later.
 */
async function resolveCreatorUniversityId(): Promise<string | null> {
  const session = await getSessionUser();

  if (!session) {
    return null;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("university_memberships")
    .select("university_id")
    .eq("user_id", session.user.id)
    .eq("status", "active");

  if (error) {
    throw new DataAccessError("Could not resolve your university", error.code);
  }

  const universityIds = [
    ...new Set((data ?? []).map((row) => row.university_id)),
  ];
  const [onlyUniversityId] = universityIds;

  return universityIds.length === 1 && onlyUniversityId
    ? onlyUniversityId
    : null;
}

/**
 * The caller's own profile, including the private full name and NIM.
 *
 * These columns have no client grant, so the only way to read them is this
 * SECURITY DEFINER call, which derives the owner from `auth.uid()`.
 */
export const getMyProfile = cache(async (): Promise<MyProfile | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_my_profile", {});

  if (error) {
    throw new DataAccessError("Could not load your profile", error.code);
  }

  if (data === null) {
    return null;
  }

  const parsed = myProfileSchema.safeParse(data);

  if (!parsed.success) {
    throw new DataAccessError("Your profile could not be read", "parse_error");
  }

  return parsed.data;
});

/**
 * Persists the onboarding form and marks the profile complete.
 *
 * The class name is stored as typed; matching happens separately so a save can
 * succeed even when no class matches.
 */
export async function updateMyProfile(
  input: ProfileOnboardingInput,
): Promise<MyProfile> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("update_my_profile", {
    p_full_name: input.fullName,
    p_nickname: input.nickname,
    p_nim: input.nim ?? null,
    p_university: input.university,
    p_declared_class: input.className ?? null,
  });

  if (error || data === null) {
    throw new DataAccessError("Could not save your profile", error?.code);
  }

  const parsed = myProfileSchema.safeParse(data);

  if (!parsed.success) {
    throw new DataAccessError("Your profile could not be saved", "parse_error");
  }

  return parsed.data;
}

/** Saves or clears the short profile bio. Identity comes from the session. */
export async function updateMyBio(
  input: ProfileBioInput,
): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("update_my_bio", {
    p_bio: input.bio ?? "",
  });

  if (error) {
    throw new DataAccessError("Could not save your bio", error.code);
  }

  return data ?? null;
}

/** Points the profile at a freshly stored avatar. */
export async function setMyAvatarUrl(avatarUrl: string): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_my_avatar_url", {
    p_avatar_url: avatarUrl,
  });

  if (error) {
    throw new DataAccessError("Could not save your photo", error.code);
  }
}

/**
 * Attempts to join one class by the name the student typed.
 *
 * All matching and policy decisions happen inside the database function; this
 * wrapper only normalizes the RPC result into a typed, discriminated union.
 */
export async function joinClassByName(
  rawClassName: string,
): Promise<ClassJoinResult> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("join_class_by_name", {
    p_class_name: rawClassName,
  });

  if (error || data === null) {
    throw new DataAccessError("Could not check the class name", error?.code);
  }

  const parsed = classJoinResultSchema.safeParse(data);

  if (!parsed.success) {
    throw new DataAccessError("The class check failed", "parse_error");
  }

  return parsed.data;
}

/**
 * Creates a self-organized class for the signed-in student.
 *
 * The RPC inserts the class, adds the creator as its first member
 * (`joined_via = 'student_created'`, so the auto-ketua trigger names them
 * ketua), and applies the 8-active-class cap to non-lecturers. It raises P0001
 * when the cap is reached; the route maps that to a 409.
 */
export async function createClassAsStudent(
  input: CreateClassRpcInput,
): Promise<string> {
  const supabase = await createSupabaseServerClient();
  const universityId = await resolveCreatorUniversityId();
  const { data, error } = await supabase.rpc("create_class_as_student", {
    p_proposed_slug: input.slug,
    p_proposed_name: input.name,
    p_course_name: input.courseName,
    p_semester: input.semester,
    p_academic_year: input.academicYear,
    p_description: input.description,
    p_join_policy: input.joinPolicy,
    p_university_id: universityId ?? undefined,
  });

  if (error || data === null) {
    throw new DataAccessError("Could not create your class", error?.code);
  }

  return data as string;
}

/**
 * Creates the class when onboarding hits a no-match.
 *
 * The slug fallback is the normalized class name when the typed value has no
 * usable slug shape, so the RPC never rejects a legal typed name. Description
 * is synthesized from the class name because the onboarding form has no
 * description field; the student can edit it later.
 */
export async function joinOrCreateClass(
  className: string,
): Promise<ClassJoinResult> {
  const canonical = parseCanonicalClassName(className);

  if (canonical) {
    return joinOrCreateCanonicalClass(canonical);
  }

  const joined = await joinClassByName(className);

  if (joined.status !== "no_match") {
    return joined;
  }

  const year = new Date().getFullYear();
  const slug = slugifyClassName(className);

  try {
    const created = await createClassAsStudent({
      slug,
      name: className,
      courseName: className,
      semester: "Ganjil",
      academicYear: `${year}/${year + 1}`,
      description: `Kelas yang dibuat saat onboarding oleh mahasiswa untuk ${className}.`,
      joinPolicy: "open",
    });

    return {
      status: "joined",
      classId: created,
      slug,
      name: className,
    };
  } catch (error) {
    if (error instanceof DataAccessError && error.code === "23505") {
      return joinClassByName(slug);
    }

    throw error;
  }
}

/**
 * Joins an existing canonical class (`05TPLM002-24/25`) or auto-creates it
 * when nobody has created that cohort class yet.
 *
 * If two students submit simultaneously (`23505`), the second request falls
 * back to `joinClassByName` so there is no collision.
 */
export async function joinOrCreateCanonicalClass(
  identity: CanonicalClassIdentity,
): Promise<ClassJoinResult & { autoCreated?: boolean }> {
  const bySlug = await joinClassByName(identity.slug);

  if (bySlug.status !== "no_match") {
    return bySlug;
  }

  const byName = await joinClassByName(identity.name);

  if (byName.status !== "no_match") {
    return byName;
  }

  try {
    const created = await createClassAsStudent({
      slug: identity.slug,
      name: identity.name,
      courseName: identity.classCode,
      semester: identity.semesterLabel,
      academicYear: identity.academicYear,
      description: `Class workspace for ${identity.name}.`,
      joinPolicy: "open",
    });

    return {
      status: "joined",
      classId: created,
      slug: identity.slug,
      name: identity.name,
      autoCreated: true,
    };
  } catch (error) {
    if (error instanceof DataAccessError && error.code === "23505") {
      const retry = await joinClassByName(identity.slug);

      if (retry.status === "no_match") {
        throw new DataAccessError(
          "This class exists but is not currently active.",
          "22023",
        );
      }

      return retry;
    }

    throw error;
  }
}

/** Mirrors the slug rule JOIN uses server-side: lowercase letters/digits/hyphen. */
function slugifyClassName(className: string): string {
  const key = className
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  if (key.length >= 3) {
    return key;
  }

  const digits =
    className
      .match(/[a-zA-Z0-9]+/g)
      ?.join("")
      .toLowerCase() ?? "";
  const fallback = `${digits}${"0".repeat(Math.max(0, 3 - digits.length))}`;
  return fallback.length >= 3 ? fallback.slice(0, 80) : "ko-kelas";
}
