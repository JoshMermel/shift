#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <queue>
#include <random>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using namespace std;

static const int DR[4] = {-1, 1, 0, 0};
static const int DC[4] = {0, 0, -1, 1};
static const char DCH[4] = {'U', 'D', 'L', 'R'};

struct IceBookSpec {
    int id;
    string slug;
    string name;
    string subtitle;
    int w;
    vector<int> color_counts;
    int min_blocks;
    int max_blocks;
    int max_inert;
    vector<int> opt_wave;
    int search_trials;
    int bfs_state_cap;
};

struct IceCandidate {
    int w = 0;
    int n_pawns = 0;
    int n_colors = 0;
    uint64_t wall_mask = 0;
    vector<int> walls;
    array<int, 5> colors{};
    array<int, 5> start_pos{};
    array<int, 5> goal_pos{};
    vector<pair<int, int>> groups;

    int opt = 0;
    string solution_str;
    int n_opt_paths = 0;
    int first_opt_moves = 0;
    double avg_opt_branch = 0.0;
    int pawn_catches = 0;
    int open_goals = 0;
    double avg_slide_len = 0.0;
    int min_detour_steps = 0;
    int must_unpark = 0;
    int greedy_solved = 0;
    int brake_blocks = 0;
    int barrier_blocks = 0;
    int inert_blocks = 0;
    int red_herring_blocks = 0;
    double score = -1e9;
    uint64_t canon_hash = 0;
    uint64_t wall_hash = 0;
};

// Up to 6x6 (36 cells -> 6 bits per pawn, up to 5 pawns = 30 bits in uint32_t)
static inline uint32_t pack_state(const array<int, 5>& pos, int n, const vector<pair<int, int>>& groups) {
    array<int, 5> tmp = pos;
    for (auto [l, r] : groups) {
        if (r - l > 1) sort(tmp.begin() + l, tmp.begin() + r);
    }
    uint32_t s = 0;
    for (int i = 0; i < n; ++i) s |= (uint32_t(tmp[i]) << (6 * i));
    return s;
}

static inline void unpack_state(uint32_t s, int n, array<int, 5>& pos) {
    for (int i = 0; i < n; ++i) pos[i] = int((s >> (6 * i)) & 63u);
}

struct IceStepInfo {
    uint32_t next_state;
    int moved_pawns;
    int total_slid;
    int pawn_catches;
    uint64_t bumped_wall_mask;
    uint64_t traversed_mask;
};

static inline IceStepInfo ice_step(int w, int n_pawns, const vector<pair<int, int>>& groups,
                                   uint64_t wall_mask, uint32_t s, int dir) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    int dr = DR[dir], dc = DC[dir];

    array<int, 5> order;
    for (int i = 0; i < n_pawns; ++i) order[i] = i;
    sort(order.begin(), order.begin() + n_pawns, [&](int a, int b) {
        return ((pos[a] / w) * dr + (pos[a] % w) * dc) >
               ((pos[b] / w) * dr + (pos[b] % w) * dc);
    });

    uint64_t occ = 0;
    array<int, 5> npos{};
    IceStepInfo info{0, 0, 0, 0, 0, 0};

    for (int k = 0; k < n_pawns; ++k) {
        int i = order[k];
        int r = pos[i] / w, c = pos[i] % w;
        info.traversed_mask |= (1ULL << pos[i]);
        int slid = 0;
        int stop_reason = 0; // 1=edge, 2=wall, 3=pawn
        int hit_wall = -1;
        while (true) {
            int nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= w || nc < 0 || nc >= w) {
                stop_reason = 1;
                break;
            }
            int np = nr * w + nc;
            if (wall_mask & (1ULL << np)) {
                stop_reason = 2;
                hit_wall = np;
                break;
            }
            if (occ & (1ULL << np)) {
                stop_reason = 3;
                break;
            }
            r = nr;
            c = nc;
            slid++;
            info.traversed_mask |= (1ULL << np);
        }
        int fp = r * w + c;
        npos[i] = fp;
        occ |= (1ULL << fp);
        if (stop_reason == 2 && hit_wall >= 0) {
            info.bumped_wall_mask |= (1ULL << hit_wall);
        }
        if (slid > 0) {
            info.moved_pawns++;
            info.total_slid += slid;
            if (stop_reason == 3) info.pawn_catches++;
        }
    }
    info.next_state = pack_state(npos, n_pawns, groups);
    return info;
}

static bool is_clean_ice_layout(int w, uint64_t wall_mask) {
    int n = w * w, total = 0, start = -1;
    for (int i = 0; i < n; ++i) {
        if (!(wall_mask & (1ULL << i))) {
            total++;
            if (start == -1) start = i;
        }
    }
    if (start == -1) return false;
    uint64_t vis = 1ULL << start;
    queue<int> q;
    q.push(start);
    int cnt = 1;
    while (!q.empty()) {
        int u = q.front(); q.pop();
        int r = u / w, c = u % w;
        for (int d = 0; d < 4; ++d) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < w && nc >= 0 && nc < w) {
                int v = nr * w + nc;
                if (!(wall_mask & (1ULL << v)) && !(vis & (1ULL << v))) {
                    vis |= (1ULL << v);
                    cnt++;
                    q.push(v);
                }
            }
        }
    }
    if (cnt != total) return false;
    int deg1 = 0;
    for (int i = 0; i < n; ++i) {
        if (wall_mask & (1ULL << i)) continue;
        int r = i / w, c = i % w, deg = 0;
        for (int d = 0; d < 4; ++d) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < w && nc >= 0 && nc < w && !(wall_mask & (1ULL << (nr * w + nc)))) deg++;
        }
        if (deg <= 1) deg1++;
    }
    return deg1 <= 2;
}

static int min_manhattan(int w, int n_pawns, const vector<pair<int, int>>& groups,
                         const array<int, 5>& goal_pos, uint32_t s) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    int total = 0;
    for (auto [l, r] : groups) {
        int k = r - l;
        if (k == 1) {
            total += abs(pos[l] / w - goal_pos[l] / w) + abs(pos[l] % w - goal_pos[l] % w);
        } else {
            array<int, 5> perm;
            for (int i = 0; i < k; ++i) perm[i] = i;
            int best = 1e9;
            do {
                int sum = 0;
                for (int i = 0; i < k; ++i) {
                    int p = pos[l + i], g = goal_pos[l + perm[i]];
                    sum += abs(p / w - g / w) + abs(p % w - g % w);
                }
                if (sum < best) best = sum;
            } while (next_permutation(perm.begin(), perm.begin() + k));
            total += best;
        }
    }
    return total;
}

static int count_on_matching_goal(int n_pawns, const vector<pair<int, int>>& groups,
                                  const array<int, 5>& goal_pos, uint32_t s) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    int cnt = 0;
    for (auto [l, r] : groups) {
        uint64_t gmask = 0;
        for (int i = l; i < r; ++i) gmask |= (1ULL << goal_pos[i]);
        for (int i = l; i < r; ++i) if (gmask & (1ULL << pos[i])) cnt++;
    }
    return cnt;
}

static int ice_bfs_bounded(int w, int n_pawns, const vector<pair<int, int>>& groups,
                           uint64_t wall_mask, uint32_t start, uint32_t goal,
                           int max_depth, int max_nodes = 40000) {
    if (start == goal) return 0;
    unordered_map<uint32_t, int> dist;
    dist.reserve(2048);
    queue<uint32_t> q;
    dist[start] = 0;
    q.push(start);
    while (!q.empty() && (int)dist.size() < max_nodes) {
        uint32_t u = q.front(); q.pop();
        int d = dist[u];
        if (d >= max_depth) continue;
        for (int dir = 0; dir < 4; ++dir) {
            uint32_t v = ice_step(w, n_pawns, groups, wall_mask, u, dir).next_state;
            if (v == goal) return d + 1;
            if (dist.find(v) == dist.end()) {
                dist[v] = d + 1;
                q.push(v);
            }
        }
    }
    return -1;
}

static uint64_t hash_bytes(const vector<uint8_t>& v) {
    uint64_t h = 14695981039346656037ULL;
    for (uint8_t b : v) {
        h ^= b;
        h *= 1099511628211ULL;
    }
    return h;
}

static inline int xform_pos(int p, int w, int t) {
    int r = p / w, c = p % w;
    if (t & 1) c = w - 1 - c;
    if (t & 2) r = w - 1 - r;
    if (t & 4) swap(r, c);
    return r * w + c;
}

static uint64_t canonical_wall_hash(int w, const vector<int>& walls) {
    vector<uint8_t> best;
    for (int t = 0; t < 8; ++t) {
        vector<uint8_t> cur;
        cur.push_back(uint8_t(w));
        vector<uint8_t> tw;
        for (int p : walls) tw.push_back(uint8_t(xform_pos(p, w, t)));
        sort(tw.begin(), tw.end());
        cur.insert(cur.end(), tw.begin(), tw.end());
        if (best.empty() || cur < best) best = std::move(cur);
    }
    return hash_bytes(best);
}

static uint64_t canonical_board_hash(const IceCandidate& cand) {
    vector<uint8_t> best;
    for (int t = 0; t < 8; ++t) {
        vector<uint8_t> tw;
        for (int p : cand.walls) tw.push_back(uint8_t(xform_pos(p, cand.w, t)));
        sort(tw.begin(), tw.end());

        vector<pair<int, int>> sp, gp;
        for (int i = 0; i < cand.n_pawns; ++i) {
            sp.push_back({xform_pos(cand.start_pos[i], cand.w, t), cand.colors[i]});
            gp.push_back({xform_pos(cand.goal_pos[i], cand.w, t), cand.colors[i]});
        }
        sort(sp.begin(), sp.end());
        sort(gp.begin(), gp.end());
        array<int, 5> cmap;
        cmap.fill(-1);
        int nxt_c = 0;
        for (auto& [pos, col] : sp) {
            if (cmap[col] == -1) cmap[col] = nxt_c++;
            col = cmap[col];
        }
        for (auto& [pos, col] : gp) col = cmap[col];
        sort(gp.begin(), gp.end());

        vector<uint8_t> cur;
        cur.push_back(uint8_t(cand.w));
        cur.push_back(uint8_t(tw.size()));
        cur.insert(cur.end(), tw.begin(), tw.end());
        for (auto [pos, col] : sp) { cur.push_back(uint8_t(pos)); cur.push_back(uint8_t(col)); }
        for (auto [pos, col] : gp) { cur.push_back(uint8_t(pos)); cur.push_back(uint8_t(col)); }
        if (best.empty() || cur < best) best = std::move(cur);
    }
    return hash_bytes(best);
}

static bool evaluate_ice_candidate(IceCandidate& cand,
                                   const IceBookSpec& spec,
                                   const unordered_map<uint32_t, int>& dist,
                                   const vector<vector<uint32_t>>& layers,
                                   const unordered_map<uint32_t, vector<uint32_t>>& rev_graph,
                                   uint32_t start,
                                   uint32_t goal) {
    int opt = cand.opt;
    int w = cand.w;
    int n_pawns = cand.n_pawns;

    // 1. Optimal DAG reverse ways
    unordered_map<uint32_t, int> ways_to_goal;
    ways_to_goal[goal] = 1;
    for (int d = opt - 1; d >= 0; --d) {
        for (uint32_t u : layers[d]) {
            int sum = 0;
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = ice_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                auto it = ways_to_goal.find(v);
                if (it != ways_to_goal.end()) {
                    auto dit = dist.find(v);
                    if (dit != dist.end() && dit->second == d + 1) sum = min(1000, sum + it->second);
                }
            }
            if (sum > 0) ways_to_goal[u] = sum;
        }
    }
    cand.n_opt_paths = ways_to_goal[start];
    if (cand.n_opt_paths <= 0) return false;
    if (opt >= 5 && cand.n_opt_paths > 2) return false;
    if (opt <= 4 && cand.n_opt_paths > 4) return false;

    cand.first_opt_moves = 0;
    for (int dir = 0; dir < 4; ++dir) {
        uint32_t v = ice_step(w, n_pawns, cand.groups, cand.wall_mask, start, dir).next_state;
        auto dit = dist.find(v);
        if (ways_to_goal.count(v) && dit != dist.end() && dit->second == 1) cand.first_opt_moves++;
    }
    if (opt >= 6 && cand.first_opt_moves > 2) return false;

    int dag_nodes = 0, dag_edges = 0;
    for (int d = 0; d < opt; ++d) {
        for (uint32_t u : layers[d]) {
            if (!ways_to_goal.count(u)) continue;
            dag_nodes++;
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = ice_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                auto dit = dist.find(v);
                if (ways_to_goal.count(v) && dit != dist.end() && dit->second == d + 1) dag_edges++;
            }
        }
    }
    cand.avg_opt_branch = dag_nodes ? double(dag_edges) / dag_nodes : 1.0;
    if (opt >= 6 && cand.avg_opt_branch > 1.25) return false;

    // 2. DP over optimal DAG for detour & unpark
    unordered_map<uint32_t, int> dp_detour, dp_unpark;
    dp_detour[start] = 0;
    dp_unpark[start] = 0;
    for (int d = 0; d < opt; ++d) {
        for (uint32_t u : layers[d]) {
            if (!ways_to_goal.count(u)) continue;
            int mu = min_manhattan(w, n_pawns, cand.groups, cand.goal_pos, u);
            int gu = count_on_matching_goal(n_pawns, cand.groups, cand.goal_pos, u);
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = ice_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                auto dit = dist.find(v);
                if (!ways_to_goal.count(v) || dit == dist.end() || dit->second != d + 1) continue;
                int mv = min_manhattan(w, n_pawns, cand.groups, cand.goal_pos, v);
                int gv = count_on_matching_goal(n_pawns, cand.groups, cand.goal_pos, v);
                int nd = dp_detour[u] + (mv > mu ? 1 : 0);
                int nu = dp_unpark[u] | (gv < gu ? 1 : 0);
                if (!dp_detour.count(v) || nd < dp_detour[v]) dp_detour[v] = nd;
                if (!dp_unpark.count(v) || nu < dp_unpark[v]) dp_unpark[v] = nu;
            }
        }
    }
    cand.min_detour_steps = dp_detour[goal];
    cand.must_unpark = dp_unpark[goal];

    // 3. Trace representative optimal path + slide distance + pawn catches + traversed cells
    uint32_t cur = start;
    cand.solution_str.clear();
    cand.pawn_catches = 0;
    int total_slid = 0;
    uint64_t opt_traversed = 0;
    vector<uint32_t> rep_path;
    rep_path.push_back(cur);

    for (int d = 0; d < opt; ++d) {
        int chosen_dir = -1;
        IceStepInfo chosen_info{};
        for (int dir = 0; dir < 4; ++dir) {
            auto info = ice_step(w, n_pawns, cand.groups, cand.wall_mask, cur, dir);
            auto dit = dist.find(info.next_state);
            if (ways_to_goal.count(info.next_state) && dit != dist.end() && dit->second == d + 1) {
                chosen_dir = dir;
                chosen_info = info;
                break;
            }
        }
        if (chosen_dir == -1) return false;
        cand.solution_str.push_back(DCH[chosen_dir]);
        if (chosen_info.pawn_catches > 0) cand.pawn_catches++;
        total_slid += chosen_info.total_slid;
        opt_traversed |= chosen_info.traversed_mask;
        cur = chosen_info.next_state;
        rep_path.push_back(cur);
    }
    cand.avg_slide_len = double(total_slid) / max(1, opt * n_pawns);

    // Count open-interior goals (no adjacent wall and not on border => MUST use pawn bumper!)
    cand.open_goals = 0;
    for (int i = 0; i < n_pawns; ++i) {
        int r = cand.goal_pos[i] / w, c = cand.goal_pos[i] % w;
        if (r > 0 && r < w - 1 && c > 0 && c < w - 1) {
            bool adj_w = false;
            for (int d = 0; d < 4; ++d) {
                if (cand.wall_mask & (1ULL << ((r + DR[d]) * w + (c + DC[d])))) adj_w = true;
            }
            if (!adj_w) cand.open_goals++;
        }
    }

    // 4. Greedy-Manhattan baseline
    cand.greedy_solved = 0;
    uint64_t greedy_bumped = 0;
    {
        uint32_t gs = start;
        unordered_set<uint32_t> gv;
        gv.insert(gs);
        for (int step = 0; step < opt + 4; ++step) {
            int bsc = 1e9;
            uint32_t bns = gs;
            uint64_t bbump = 0;
            bool fnd = false;
            for (int dir = 0; dir < 4; ++dir) {
                auto info = ice_step(w, n_pawns, cand.groups, cand.wall_mask, gs, dir);
                if (info.next_state == goal) { bns = info.next_state; bbump = info.bumped_wall_mask; fnd = true; break; }
                if (gv.count(info.next_state)) continue;
                int sc = min_manhattan(w, n_pawns, cand.groups, cand.goal_pos, info.next_state) * 10
                         - count_on_matching_goal(n_pawns, cand.groups, cand.goal_pos, info.next_state);
                if (sc < bsc) { bsc = sc; bns = info.next_state; bbump = info.bumped_wall_mask; fnd = true; }
            }
            if (!fnd) break;
            greedy_bumped |= bbump;
            gs = bns;
            gv.insert(gs);
            if (gs == goal) { cand.greedy_solved = 1; break; }
        }
    }
    if (opt >= 5 && cand.greedy_solved) return false;

    // 5. Full-graph exact dead-end check off the optimal path (ZERO traps!)
    {
        unordered_set<uint32_t> can_win;
        can_win.reserve(rev_graph.size());
        queue<uint32_t> rq;
        can_win.insert(goal);
        rq.push(goal);
        while (!rq.empty()) {
            uint32_t v = rq.front(); rq.pop();
            auto it = rev_graph.find(v);
            if (it == rev_graph.end()) continue;
            for (uint32_t u : it->second) {
                if (!can_win.count(u)) {
                    can_win.insert(u);
                    rq.push(u);
                }
            }
        }
        for (int d = 0; d < opt; ++d) {
            uint32_t u = rep_path[d];
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = ice_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                if (v == u) continue;
                if (!can_win.count(v)) return false;
            }
        }
    }

    // 6. Block ablation (Brake vs Barrier vs Plausible Red Herring)
    cand.brake_blocks = cand.barrier_blocks = cand.inert_blocks = cand.red_herring_blocks = 0;
    for (int bpos : cand.walls) {
        uint64_t mod_mask = cand.wall_mask & ~(1ULL << bpos);
        int mod_opt = ice_bfs_bounded(w, n_pawns, cand.groups, mod_mask, start, goal, opt, 30000);
        if (mod_opt == -1) {
            cand.brake_blocks++;
        } else if (mod_opt < opt) {
            cand.barrier_blocks++;
        } else {
            cand.inert_blocks++;
            bool near_action = (greedy_bumped & (1ULL << bpos)) != 0;
            if (!near_action) {
                int br = bpos / w, bc = bpos % w;
                for (int d = 0; d < 4; ++d) {
                    int nr = br + DR[d], nc = bc + DC[d];
                    if (nr >= 0 && nr < w && nc >= 0 && nc < w) {
                        if (opt_traversed & (1ULL << (nr * w + nc))) {
                            near_action = true;
                            break;
                        }
                    }
                }
            }
            if (near_action) cand.red_herring_blocks++;
        }
    }
    if (cand.inert_blocks > spec.max_inert) return false;
    if (cand.inert_blocks > cand.red_herring_blocks) return false;
    if (opt >= 3 && (cand.brake_blocks + cand.barrier_blocks) == 0) return false;
    if (opt >= 6 && (cand.brake_blocks + cand.barrier_blocks) < 2) return false;

    // 7. Ice Solve-Feel Quality Score
    double sc = 0.0;
    sc += (cand.n_opt_paths == 1) ? 3.5 : 1.0;
    sc += (cand.first_opt_moves == 1) ? 2.5 : 0.0;
    sc += 3.0 * max(0.0, 2.0 - cand.avg_opt_branch);
    sc += 3.5 * min(cand.open_goals, 2); // Signature Ice "mid-air catch" magic!
    sc += 1.5 * min(cand.pawn_catches, 4);
    sc += 1.6 * min(cand.min_detour_steps, 5);
    sc += cand.must_unpark ? 2.2 : 0.0;
    sc += 1.8 * min(2.5, cand.avg_slide_len); // Reward satisfying ice slides!
    sc += 1.4 * min(cand.brake_blocks, 3);
    sc += 1.2 * min(cand.barrier_blocks, 2);
    sc += 0.8 * min(cand.red_herring_blocks, 2);

    cand.score = sc;
    cand.canon_hash = canonical_board_hash(cand);
    cand.wall_hash = canonical_wall_hash(w, cand.walls);
    return true;
}

static vector<int> make_wave(int min_opt, int max_opt) {
    // 100-level sawtooth pacing wave (10 waves of 10 levels: climb -> breather dip -> higher peak)
    vector<int> res(100);
    for (int i = 0; i < 100; ++i) {
        int wave = i / 10;
        int pos = i % 10;
        double peak = 0.24 + 0.76 * (double(wave) / 9.0);
        double floor_v = max(0.0, peak - 0.34);
        double norm = floor_v + (peak - floor_v) * (double(pos) / 9.0);
        if (wave == 0) norm = 0.24 * (double(pos) / 9.0);
        int v = min_opt + int(round(norm * (max_opt - min_opt)));
        res[i] = max(min_opt, min(max_opt, v));
    }
    return res;
}

static void generate_ice_book(const IceBookSpec& spec, mt19937& rng,
                              unordered_set<uint64_t>& global_seen,
                              vector<IceCandidate>& out_levels) {
    int w = spec.w;
    int n_cells = w * w;
    int n_pawns = accumulate(spec.color_counts.begin(), spec.color_counts.end(), 0);
    array<int, 5> base_colors{};
    vector<pair<int, int>> groups;
    int p_idx = 0;
    for (int c = 0; c < (int)spec.color_counts.size(); ++c) {
        int l = p_idx;
        for (int k = 0; k < spec.color_counts[c]; ++k) base_colors[p_idx++] = c;
        groups.push_back({l, p_idx});
    }

    unordered_map<int, int> needed;
    int max_needed_opt = 0;
    for (int d : spec.opt_wave) {
        needed[d]++;
        max_needed_opt = max(max_needed_opt, d);
    }
    auto pool_target = [&](int d) { return max(needed[d] * 6, 18); };

    unordered_map<int, vector<IceCandidate>> pool;
    unordered_set<uint64_t> local_seen;
    int total_eval = 0;

    for (int trial = 0; trial < spec.search_trials; ++trial) {
        bool all_abundant = true;
        for (auto& [d, cnt] : needed) {
            if ((int)pool[d].size() < pool_target(d)) { all_abundant = false; break; }
        }
        if (all_abundant) break;

        int nb = spec.min_blocks + int(rng() % (spec.max_blocks - spec.min_blocks + 1));
        vector<int> cells(n_cells);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);
        uint64_t wall_mask = 0;
        vector<int> walls;
        for (int i = 0; i < nb; ++i) {
            wall_mask |= (1ULL << cells[i]);
            walls.push_back(cells[i]);
        }
        sort(walls.begin(), walls.end());
        if (!is_clean_ice_layout(w, wall_mask)) continue;

        array<int, 5> spos{};
        for (int i = 0; i < n_pawns; ++i) spos[i] = cells[nb + i];
        for (auto [l, r] : groups) if (r - l > 1) sort(spos.begin() + l, spos.begin() + r);
        uint32_t start = pack_state(spos, n_pawns, groups);

        // Full exact BFS (ice reachable graphs are compact!)
        unordered_map<uint32_t, int> dist, ways;
        dist.reserve(4096);
        ways.reserve(4096);
        queue<uint32_t> q;
        dist[start] = 0;
        ways[start] = 1;
        q.push(start);
        vector<uint32_t> all_nodes;
        vector<vector<uint32_t>> layers(max_needed_opt + 1);
        bool capped = false;

        while (!q.empty()) {
            uint32_t u = q.front(); q.pop();
            all_nodes.push_back(u);
            int d = dist[u];
            if (d <= max_needed_opt) layers[d].push_back(u);
            if ((int)dist.size() >= spec.bfs_state_cap) { capped = true; break; }
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = ice_step(w, n_pawns, groups, wall_mask, u, dir).next_state;
                if (v == u) continue;
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    ways[v] = ways[u];
                    q.push(v);
                } else if (it->second == d + 1) {
                    ways[v] = min(1000, ways[v] + ways[u]);
                }
            }
        }
        if (capped) continue;

        // Build reverse graph once for this board (fast dead-end checks across sampled goals)
        unordered_map<uint32_t, vector<uint32_t>> rev;
        rev.reserve(all_nodes.size());
        for (uint32_t u : all_nodes) {
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = ice_step(w, n_pawns, groups, wall_mask, u, dir).next_state;
                if (v != u) rev[v].push_back(u);
            }
        }

        for (int d = max_needed_opt; d >= 3; --d) {
            if (!needed.count(d) || (int)pool[d].size() >= pool_target(d)) continue;
            if (layers[d].empty()) continue;

            vector<uint32_t> crisp;
            int max_w = (d >= 5) ? 2 : 4;
            for (uint32_t v : layers[d]) {
                if (ways[v] <= max_w) crisp.push_back(v);
            }
            if (crisp.empty()) continue;
            shuffle(crisp.begin(), crisp.end(), rng);
            int tries = min((int)crisp.size(), 4);
            int added = 0;
            for (int k = 0; k < tries && added < 1; ++k) {
                uint32_t g = crisp[k];
                IceCandidate cand;
                cand.w = w;
                cand.n_pawns = n_pawns;
                cand.n_colors = (int)spec.color_counts.size();
                cand.wall_mask = wall_mask;
                cand.walls = walls;
                cand.colors = base_colors;
                cand.start_pos = spos;
                unpack_state(g, n_pawns, cand.goal_pos);
                cand.groups = groups;
                cand.opt = d;

                total_eval++;
                if (evaluate_ice_candidate(cand, spec, dist, layers, rev, start, g)) {
                    if (!global_seen.count(cand.canon_hash) && !local_seen.count(cand.canon_hash)) {
                        local_seen.insert(cand.canon_hash);
                        pool[d].push_back(std::move(cand));
                        added++;
                    }
                }
            }
        }
    }

    for (auto& [d, vec] : pool) {
        sort(vec.begin(), vec.end(), [](const IceCandidate& a, const IceCandidate& b) {
            return a.score > b.score;
        });
    }

    out_levels.clear();
    unordered_map<uint64_t, int> wall_use;
    uint64_t prev_wall = 0;
    int pure_cnt = 0, rh_cnt = 0;

    for (int slot = 0; slot < (int)spec.opt_wave.size(); ++slot) {
        int target_d = spec.opt_wave[slot];
        int actual_d = target_d;
        if (pool[target_d].empty()) {
            for (int delta = 1; delta <= 3; ++delta) {
                if (!pool[target_d - delta].empty()) { actual_d = target_d - delta; break; }
                if (!pool[target_d + delta].empty()) { actual_d = target_d + delta; break; }
            }
        }
        auto& cvec = pool[actual_d];
        int best_i = -1;
        double best_adj = -1e18;
        bool prefer_rh = (rh_cnt <= pure_cnt) && (actual_d >= 4);

        for (int i = 0; i < (int)cvec.size(); ++i) {
            const auto& c = cvec[i];
            if (global_seen.count(c.canon_hash)) continue;
            double adj = c.score;
            if (c.wall_hash == prev_wall) adj -= 12.0;
            adj -= 8.0 * wall_use[c.wall_hash];
            if (prefer_rh && c.inert_blocks > 0) adj += 1.8;
            if (!prefer_rh && c.inert_blocks == 0) adj += 1.8;
            if (adj > best_adj) { best_adj = adj; best_i = i; }
        }
        if (best_i == -1) {
            cerr << "WARNING: Ice Book " << spec.id << " slot " << slot << " unfilled!\n";
            continue;
        }
        IceCandidate chosen = cvec[best_i];
        cvec.erase(cvec.begin() + best_i);
        global_seen.insert(chosen.canon_hash);
        wall_use[chosen.wall_hash]++;
        prev_wall = chosen.wall_hash;
        if (chosen.inert_blocks == 0) pure_cnt++; else rh_cnt++;
        out_levels.push_back(std::move(chosen));
    }

    int n = max(1, (int)out_levels.size());
    int min_o = 99, max_o = 0, uniq = 0, first1 = 0, pwn_c = 0, open_g = 0, grdy = 0, unpk = 0;
    double avg_o = 0, avg_b = 0, avg_i = 0, avg_br = 0, avg_sl = 0;
    for (const auto& c : out_levels) {
        min_o = min(min_o, c.opt);
        max_o = max(max_o, c.opt);
        avg_o += c.opt;
        avg_b += c.walls.size();
        avg_i += c.inert_blocks;
        avg_br += c.avg_opt_branch;
        avg_sl += c.avg_slide_len;
        if (c.n_opt_paths == 1) uniq++;
        if (c.first_opt_moves == 1) first1++;
        if (c.pawn_catches > 0) pwn_c++;
        if (c.open_goals > 0) open_g++;
        if (c.greedy_solved) grdy++;
        if (c.must_unpark) unpk++;
    }
    cout << "Ice Book " << (spec.id - 100) << " (" << left << setw(11) << spec.name << right
         << " " << w << "x" << w << " " << n_pawns << "p " << spec.color_counts.size() << "c): "
         << n << " lvls | opt=" << min_o << ".." << max_o << " (avg " << fixed << setprecision(1) << avg_o / n << ")"
         << " | blk=" << avg_b / n << " (inrt=" << avg_i / n << ", pure=" << pure_cnt << "/rh=" << rh_cnt << ")"
         << " | uniq=" << (100 * uniq / n) << "% 1st=1:" << (100 * first1 / n) << "% br=" << setprecision(2) << avg_br / n
         << " | pwnC=" << (100 * pwn_c / n) << "% openG=" << (100 * open_g / n) << "% slide=" << setprecision(1) << avg_sl / n
         << " | grdy=" << (100 * grdy / n) << "% unpk=" << (100 * unpk / n) << "% | uWalls=" << wall_use.size()
         << " | evals=" << total_eval << "\n" << flush;
}

int main(int argc, char** argv) {
    string out_path = (argc > 1) ? argv[1] : "ice_books.json";

    vector<IceBookSpec> books = {
        {101, "ice-4x4-1c", "4×4 · 3 Dots · 1 Color",  "", 4, {3},       2, 4, 1, make_wave(3, 11), 6500, 12000},
        {102, "ice-4x4-2c", "4×4 · 4 Dots · 2 Colors", "", 4, {2,2},     2, 4, 1, make_wave(4, 13), 6500, 20000},
        {103, "ice-5x5-4c", "5×5 · 4 Dots · 4 Colors", "", 5, {1,1,1,1}, 3, 6, 2, make_wave(5, 14), 5500, 30000},
        {104, "ice-6x6-4c", "6×6 · 4 Dots · 4 Colors", "", 6, {1,1,1,1}, 4, 8, 2, make_wave(6, 15), 5500, 35000},
    };

    mt19937 rng(20261222);
    unordered_set<uint64_t> global_seen;
    vector<vector<IceCandidate>> all_books(books.size());

    for (size_t i = 0; i < books.size(); ++i) {
        generate_ice_book(books[i], rng, global_seen, all_books[i]);
    }

    ofstream out(out_path);
    out << "{\n  \"books\": [\n";
    for (size_t bi = 0; bi < books.size(); ++bi) {
        const auto& b = books[bi];
        const auto& lvls = all_books[bi];
        out << "    {\n";
        out << "      \"id\": " << b.id << ",\n";
        out << "      \"mode\": \"ice\",\n";
        out << "      \"slug\": \"" << b.slug << "\",\n";
        out << "      \"name\": \"" << b.name << "\",\n";
        out << "      \"subtitle\": \"" << b.subtitle << "\",\n";
        out << "      \"size\": " << b.w << ",\n";
        out << "      \"colors\": " << b.color_counts.size() << ",\n";
        out << "      \"levels\": [\n";
        for (size_t li = 0; li < lvls.size(); ++li) {
            const auto& c = lvls[li];
            out << "        {\"id\":" << (li + 1)
                << ",\"size\":" << c.w
                << ",\"opt\":" << c.opt
                << ",\"solution\":\"" << c.solution_str << "\""
                << ",\"walls\":[";
            for (size_t k = 0; k < c.walls.size(); ++k) {
                if (k) out << ",";
                out << c.walls[k];
            }
            out << "],\"pawns\":[";
            for (int k = 0; k < c.n_pawns; ++k) {
                if (k) out << ",";
                out << "[" << c.colors[k] << "," << c.start_pos[k] << "]";
            }
            out << "],\"goals\":[";
            for (int k = 0; k < c.n_pawns; ++k) {
                if (k) out << ",";
                out << "[" << c.colors[k] << "," << c.goal_pos[k] << "]";
            }
            out << "],\"meta\":{\"paths\":" << c.n_opt_paths
                << ",\"detour\":" << c.min_detour_steps
                << ",\"pawnShear\":" << c.pawn_catches
                << ",\"brake\":" << c.brake_blocks
                << ",\"barrier\":" << c.barrier_blocks
                << ",\"inert\":" << c.inert_blocks
                << ",\"unpark\":" << c.must_unpark
                << ",\"openGoals\":" << c.open_goals
                << ",\"score\":" << fixed << setprecision(1) << c.score
                << "}}" << (li + 1 < lvls.size() ? "," : "") << "\n";
        }
        out << "      ]\n";
        out << "    }" << (bi + 1 < books.size() ? "," : "") << "\n";
    }
    out << "  ]\n}\n";
    cout << "\nWrote " << out_path << " (" << global_seen.size() << " unique original Ice puzzles)\n";
    return 0;
}
