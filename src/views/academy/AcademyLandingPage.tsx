import React from 'react';
import { useRouter } from '../../context/RouterContext';
import { useAcademy } from '../../context/AcademyContext';
import {
  GraduationCap,
  Sparkles,
  ArrowRight,
  Clock,
  Layers,
  Zap,
  Users,
  Compass,
} from 'lucide-react';

export const AcademyLandingPage: React.FC = () => {
  const { navigate } = useRouter();
  const { courses, categories, loadingCourses } = useAcademy();

  const featuredCourses = courses.filter((c) => c.isFeatured && c.status === 'PUBLISHED').slice(0, 3);
  const displayCourses = featuredCourses.length > 0 ? featuredCourses : courses.slice(0, 3);

  return (
    <div className="min-h-screen bg-[#01213D] text-white">
      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-[#0682F4]/20 pt-20 pb-28">
        <div className="absolute inset-0 bg-radial-gradient from-[#0682F4]/15 via-transparent to-transparent pointer-events-none" />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#0682F4]/10 border border-[#0682F4]/30 text-[#08E6F9] text-xs font-semibold uppercase tracking-wider mb-6">
            <Sparkles className="w-3.5 h-3.5 text-[#08E6F9]" />
            <span>Nexovira Academy</span>
          </div>

          <h1 className="text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight text-white mb-6 uppercase">
            LEARN. BUILD.{' '}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#0682F4] via-[#06C3F8] to-[#08E6F9]">
              CREATE.
            </span>
          </h1>

          <p className="max-w-3xl text-lg sm:text-xl text-[#CCD2D9] leading-relaxed mb-10">
            Practical digital skills, guided learning and opportunities designed for the next generation of
            technology builders.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
            <button
              onClick={() => navigate('/academy/courses')}
              className="px-8 py-4 rounded-xl bg-gradient-to-r from-[#0682F4] to-[#06C3F8] text-[#01213D] font-bold text-base shadow-lg shadow-[#0682F4]/25 hover:opacity-95 transition-all flex items-center justify-center gap-2"
            >
              <span>Explore Courses</span>
              <ArrowRight className="w-5 h-5 text-[#01213D]" />
            </button>
            
          </div>

        </div>
      </section>

      {/* Featured Courses Section */}
      <section className="py-20 border-b border-[#0682F4]/20 bg-[#01213D]/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between mb-12">
            <div>
              <div className="text-xs font-bold text-[#08E6F9] uppercase tracking-wider mb-2">Curated Curriculum</div>
              <h2 className="text-3xl sm:text-4xl font-extrabold text-white">Featured Academy Tracks</h2>
            </div>
            <button
              onClick={() => navigate('/academy/courses')}
              className="mt-4 md:mt-0 text-sm font-semibold text-[#08E6F9] hover:underline flex items-center gap-1.5"
            >
              <span>View All Courses</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {loadingCourses ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {[1, 2, 3].map((i) => (
                <div key={i} className="animate-pulse bg-[#01213D] border border-[#0682F4]/20 rounded-2xl h-96" />
              ))}
            </div>
          ) : displayCourses.length === 0 ? (
            <div className="rounded-2xl border border-[#0682F4]/20 bg-[#01213D] p-10 text-center">
              <GraduationCap className="w-10 h-10 text-[#08E6F9] mx-auto mb-3" />
              <h3 className="text-lg font-bold text-white mb-2">No published courses yet</h3>
              <p className="text-sm text-[#CCD2D9]">Please check back when Nexovira Academy publishes its next course.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {displayCourses.map((course) => (
                <div
                  key={course.courseId}
                  className="group flex flex-col rounded-2xl bg-[#01213D] border border-[#0682F4]/30 overflow-hidden hover:border-[#08E6F9]/60 hover:shadow-xl hover:shadow-[#0682F4]/10 transition-all duration-300"
                >
                  <div className="relative h-40 w-full overflow-hidden bg-gradient-to-br from-[#011B33] to-[#01213D] border-b border-[#0682F4]/30 p-5 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <div className="p-2.5 rounded-xl bg-[#0682F4]/20 border border-[#0682F4]/40 text-[#08E6F9]">
                        <GraduationCap className="w-5 h-5" />
                      </div>
                      <div className="px-2.5 py-1 rounded-md bg-[#0682F4] text-[#01213D] text-xs font-bold font-mono">
                        {course.level}
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="px-2.5 py-0.5 rounded-md bg-[#01213D]/90 border border-[#0682F4]/40 text-[#08E6F9] text-xs font-semibold">
                        {course.categoryName || course.category}
                      </div>
                      <span className="text-[11px] font-mono text-[#CCD2D9]/70">Track</span>
                    </div>
                  </div>

                  <div className="p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-[#CCD2D9] mb-2">
                        <Clock className="w-3.5 h-3.5 text-[#06C3F8]" />
                        <span>{course.duration}</span>
                        <span>&bull;</span>
                        <span>{course.instructorName}</span>
                      </div>
                      <h3 className="text-xl font-bold text-white mb-2 line-clamp-2 group-hover:text-[#08E6F9] transition-colors">
                        {course.title}
                      </h3>
                      <p className="text-sm text-[#CCD2D9] line-clamp-3 mb-4 leading-relaxed">
                        {course.shortDescription}
                      </p>
                    </div>

                    <div className="pt-4 border-t border-[#0682F4]/20 flex items-center justify-between">
                      <div>
                        <div className="text-[11px] text-[#CCD2D9] uppercase tracking-wider">Application Fee</div>
                        <div className="text-lg font-extrabold text-[#08E6F9]">₦{course.scholarshipFee.toLocaleString()} NGN</div>
                      </div>
                      <button
                        onClick={() => navigate(`/academy/courses/${course.slug}`)}
                        className="px-4 py-2 rounded-lg bg-[#0682F4]/20 hover:bg-[#0682F4] text-white hover:text-[#01213D] text-xs font-bold transition-all flex items-center gap-1.5"
                      >
                        <span>View Details</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Academy Categories Section */}
      <section className="py-20 border-b border-[#0682F4]/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <div className="text-xs font-bold text-[#08E6F9] uppercase tracking-wider mb-2">Disciplines</div>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-white">Explore By Specialty</h2>
            <p className="text-[#CCD2D9] text-sm mt-3">
              Comprehensive tracks designed around commercially viable digital professions.
            </p>
          </div>

          {categories.length === 0 ? (
            <p className="text-center text-sm text-[#CCD2D9]">Course categories will appear here when Academy courses are published.</p>
          ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => navigate(`/academy/courses?category=${cat.slug}`)}
                className="p-5 rounded-xl bg-[#01213D] border border-[#0682F4]/20 hover:border-[#08E6F9]/50 hover:bg-[#0682F4]/10 transition-all text-left flex flex-col justify-between group"
              >
                <div>
                  <div className="w-10 h-10 rounded-lg bg-[#0682F4]/20 text-[#08E6F9] flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                    <Layers className="w-5 h-5" />
                  </div>
                  <h3 className="font-bold text-white text-base mb-1">{cat.name}</h3>
                  <p className="text-xs text-[#CCD2D9] line-clamp-2">{cat.description}</p>
                </div>
                <div className="mt-4 flex items-center gap-1 text-xs text-[#08E6F9] font-semibold">
                  <span>Browse track</span>
                  <ArrowRight className="w-3 h-3 group-hover:translate-x-1 transition-transform" />
                </div>
              </button>
            ))}
          </div>
          )}
        </div>
      </section>

      {/* Admissions information */}
      <section id="scholarship" className="py-20 border-b border-[#0682F4]/20 bg-[#01213D]/70">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <div className="text-xs font-bold text-[#08E6F9] uppercase tracking-wider mb-3">Admissions and fees</div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-white mb-5">Review course details before applying</h2>
          <p className="text-[#CCD2D9] text-base leading-relaxed mb-8">
            Course availability, instructor information, duration, fees and any scholarship opportunities are shown on each published course. Please rely on the current course listing and its application page for the latest confirmed information.
          </p>
          <button onClick={() => navigate('/academy/courses')} className="px-8 py-4 rounded-xl bg-gradient-to-r from-[#0682F4] to-[#06C3F8] text-[#01213D] font-bold text-base hover:opacity-95 transition-all inline-flex items-center gap-2">
            <span>View published courses</span><ArrowRight className="w-5 h-5" />
          </button>
        </div>
      </section>

      {/* Academy Benefits Section */}
      <section className="py-24 border-b border-[#0682F4]/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-16">
            <div className="text-xs font-bold text-[#08E6F9] uppercase tracking-wider mb-2">The Nexovira Advantage</div>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-white">Why Learn with Nexovira</h2>
            <p className="text-[#CCD2D9] text-sm mt-3">
              Explore practical learning opportunities and course information published by Nexovira Academy.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="p-8 rounded-2xl bg-[#01213D] border border-[#0682F4]/20 hover:border-[#0682F4] transition-all">
              <div className="w-12 h-12 rounded-xl bg-[#0682F4]/20 text-[#08E6F9] flex items-center justify-center mb-6">
                <Zap className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Practical Learning</h3>
              <p className="text-sm text-[#CCD2D9] leading-relaxed">
                Course activities and project work are described in each course outline.
              </p>
            </div>

            <div className="p-8 rounded-2xl bg-[#01213D] border border-[#0682F4]/20 hover:border-[#0682F4] transition-all">
              <div className="w-12 h-12 rounded-xl bg-[#0682F4]/20 text-[#08E6F9] flex items-center justify-center mb-6">
                <Users className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Learning Support</h3>
              <p className="text-sm text-[#CCD2D9] leading-relaxed">
                Instructor and cohort support arrangements are provided in the relevant course information.
              </p>
            </div>

            <div className="p-8 rounded-2xl bg-[#01213D] border border-[#0682F4]/20 hover:border-[#0682F4] transition-all">
              <div className="w-12 h-12 rounded-xl bg-[#0682F4]/20 text-[#08E6F9] flex items-center justify-center mb-6">
                <Compass className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Explore Opportunities</h3>
              <p className="text-sm text-[#CCD2D9] leading-relaxed">
                Learners can explore relevant opportunities across the Nexovira ecosystem. Participation or selection is not guaranteed.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Final Call to Action */}
      <section className="py-20 relative overflow-hidden">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center relative z-10">
          <h2 className="text-3xl sm:text-5xl font-extrabold text-white mb-6 uppercase tracking-tight">
            Ready to Build Your Technology Future?
          </h2>
          <p className="max-w-2xl mx-auto text-base sm:text-lg text-[#CCD2D9] mb-8">
            Explore the courses currently published by Nexovira Academy and review their requirements before applying.
          </p>
          <button
            onClick={() => navigate('/academy/courses')}
            className="px-10 py-5 rounded-xl bg-gradient-to-r from-[#0682F4] to-[#08E6F9] text-[#01213D] font-bold text-lg shadow-xl shadow-[#0682F4]/30 hover:opacity-95 transition-all inline-flex items-center gap-2"
          >
            <span>Explore Published Courses</span>
            <ArrowRight className="w-5 h-5 text-[#01213D]" />
          </button>
        </div>
      </section>
    </div>
  );
};
